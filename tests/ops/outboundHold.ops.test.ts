/**
 * A restored database stays silent until a person releases it. The restore
 * here is a real dump, with the hold appended and loaded in one transaction.
 */
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { HOLD_SQL } from "../../src/lib/outboundHold";
import {
  addHarness,
  cleanUp,
  createDatabase,
  createProject,
  dump,
  harnessResult,
  migrate,
  psql,
  script,
  serve,
  start,
  waitUntil,
} from "./helpers";
import { startReceiver, type Receiver } from "./receiver";

const RUNNER = { NODE_ENV: "test", RATE_LIMIT_AUTH_PER_MINUTE: "0" };
const EMAIL = "owner@example.com";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("restore hold", () => {
  let project: string;
  let folder: string;
  let receiver: Receiver;
  let backup: string;
  /** Event IDs by the state their job had in the backup. */
  let events: Record<
    "waiting" | "retrying" | "running" | "succeeded" | "failed",
    string
  >;
  const password = randomBytes(18).toString("base64url");
  const servers: { kill: () => void; done: Promise<unknown> }[] = [];

  beforeAll(async () => {
    project = addHarness(createProject());
    folder = mkdtempSync(path.join(tmpdir(), "cms-hold-"));
    receiver = await startReceiver(0);
    const source = createDatabase().url;
    const migrated = await migrate(project, source).done;
    expect(migrated.code, migrated.output).toBe(0);
    const owner = await script(
      project,
      source,
      "ops/bootstrap-admin",
      ["bootstrap", EMAIL],
      `${password}\n`,
      RUNNER,
    ).done;
    expect(owner.code, owner.output).toBe(0);
    const seeded = await start(
      project,
      source,
      ["run", "src/ops-harness.ts", `seed=${receiver.url}`, "jobs=5"],
      RUNNER,
    ).done;
    expect(seeded.code, seeded.output).toBe(0);
    const [waiting, retrying, running, succeeded, failed] = harnessResult<{
      eventIds: string[];
    }>(seeded.output).eventIds as [string, string, string, string, string];
    events = { waiting, retrying, running, succeeded, failed };

    const set = (event: string, change: string) =>
      psql(
        source,
        `UPDATE payload_jobs SET ${change} WHERE input->>'eventId' = '${event}'`,
      );
    set(retrying, "total_tried = 1, wait_until = now() - interval '1 minute'");
    set(running, "processing = true, updated_at = now() - interval '1 day'");
    // Old enough to be deleted, if cleanup ran.
    set(
      succeeded,
      "completed_at = now() - interval '31 days', updated_at = now() - interval '31 days'",
    );
    set(failed, "has_error = true, updated_at = now() - interval '91 days'");
    backup = dump(source);
  });

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      server.kill();
      await server.done;
    }
    receiver.deliveries.length = 0;
  });

  afterAll(async () => {
    receiver.close();
    rmSync(folder, { recursive: true, force: true });
    await cleanUp();
  });

  /** Loads the backup into an empty database in one transaction. */
  const restore = (hold = HOLD_SQL) => {
    const { url } = createDatabase();
    const file = path.join(folder, `${randomBytes(4).toString("hex")}.sql`);
    writeFileSync(file, `${backup}\n${hold}\n`);
    execFileSync(
      "psql",
      ["-X", "-q", "-1", "-v", "ON_ERROR_STOP=1", "-d", url, "-f", file],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    return url;
  };

  const runner = async (url: string) => {
    const server = await serve(
      project,
      url,
      { ...RUNNER, CMS_JOBS_AUTORUN: "true" },
      ["maintenance=200"],
    );
    servers.push(server);
    return server;
  };

  const jobs = (url: string, words: string[], input = "") =>
    script(project, url, "ops/jobs", words, input, RUNNER).done;

  const state = (url: string) =>
    psql(
      url,
      `SELECT input->>'eventId', processing, completed_at IS NOT NULL,
              has_error, total_tried
         FROM payload_jobs ORDER BY id`,
    );

  const sent = () => receiver.deliveries.map((d) => d.eventId).sort();

  const signIn = async (base: string) => {
    const response = await fetch(`${base}/api/users/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EMAIL, password }),
    });
    const { token } = (await response.json()) as { token: string };
    return { Authorization: `JWT ${token}` };
  };

  const manualRun = (base: string, headers: Record<string, string>) =>
    fetch(`${base}/api/payload-jobs/run`, { headers });

  /** Publishes a page, which queues a webhook. Returns that job's event ID. */
  const publish = async (
    url: string,
    base: string,
    headers: Record<string, string>,
    slug: string,
  ) => {
    const before = psql(url, "SELECT COALESCE(max(id), 0) FROM payload_jobs");
    const response = await fetch(`${base}/api/pages?locale=en`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Written after the restore",
        slug,
        site: Number(psql(url, "SELECT id FROM sites")),
        _status: "published",
      }),
    });
    expect(response.status, await response.text()).toBe(201);
    return psql(
      url,
      `SELECT input->>'eventId' FROM payload_jobs WHERE id > ${before}`,
    );
  };

  it("control: without the hold, a restored copy sends at once", async () => {
    const url = restore("");
    await runner(url);
    await waitUntil(
      () => receiver.deliveries.length >= 2,
      "deliveries",
      30_000,
    );
    expect(sent()).toEqual(
      expect.arrayContaining([events.waiting, events.retrying]),
    );
  });

  it("sends nothing on the timer, on request or after an edit", async () => {
    const url = restore();
    const before = state(url);
    const server = await runner(url);
    // More than two runs of the five second job timer.
    await sleep(12_000);
    expect(sent()).toEqual([]);
    // Nothing ran, was returned to waiting, or was cleaned up.
    expect(state(url)).toBe(before);

    const headers = await signIn(server.base);
    expect((await manualRun(server.base, headers)).status).toBe(401);
    for (const word of ["prune", "release-stuck"]) {
      const refused = await jobs(url, [word]);
      expect(refused.code, refused.output).toBe(1);
      expect(refused.output).toContain("on hold");
    }
    expect((await jobs(url, ["plan"])).output).toContain("on hold");

    await publish(url, server.base, headers, "after-restore");
    await sleep(7000);
    expect(sent()).toEqual([]);
    expect(state(url).startsWith(before)).toBe(true);
  });

  it("refuses in the job itself when it is run past the runner", async () => {
    const url = restore();
    const run = await start(
      project,
      url,
      ["run", "src/ops-harness.ts", "run"],
      RUNNER,
    ).done;
    expect(run.code, run.output).toBe(0);
    const { statuses } = harnessResult<{ statuses: string[] }>(run.output);
    expect(statuses).toEqual(["error", "error"]);
    expect(sent()).toEqual([]);
  });

  it("releases with send: the waiting jobs go, finished ones never", async () => {
    const url = restore();
    const server = await runner(url);
    const headers = await signIn(server.base);
    const added = await publish(url, server.base, headers, "queued-while-held");
    const before = state(url);

    const preview = await jobs(url, ["release"]);
    expect(preview.code, preview.output).toBe(0);
    expect(preview.output).toContain(
      "From the backup: 2 waiting, 1 marked running.",
    );
    expect(preview.output).toContain("Queued since the hold: 1.");
    expect(preview.output).toContain("Finished, failed or cancelled: 2.");
    // The origin, never the path.
    expect(preview.output).toContain(new URL(receiver.url).origin);
    expect(preview.output).not.toContain("/revalidate");

    for (const input of ["", "another-instance\n"]) {
      const refused = await jobs(url, ["release", "send"], input);
      expect(refused.code, refused.output).toBe(1);
      expect(refused.output).toContain("Not confirmed");
    }
    expect(state(url)).toBe(before);
    expect(sent()).toEqual([]);

    const released = await jobs(url, ["release", "send"], "local\n");
    expect(released.code, released.output).toBe(0);
    expect(released.output).toContain("Hold ended.");
    const due = [events.waiting, events.retrying, events.running, added];
    await waitUntil(() => receiver.deliveries.length >= 4, "deliveries");
    await sleep(6000);
    expect(sent()).toEqual([...due].sort());
    expect((await manualRun(server.base, headers)).status).toBe(200);
    expect((await jobs(url, ["release"])).output).toContain(
      "Nothing is on hold.",
    );
  });

  it("releases with discard: only jobs queued since the hold go", async () => {
    const url = restore();
    const server = await runner(url);
    const headers = await signIn(server.base);
    const added = await publish(url, server.base, headers, "queued-while-held");
    const total = psql(url, "SELECT count(*) FROM payload_jobs");

    const released = await jobs(url, ["release", "discard"], "local\n");
    expect(released.code, released.output).toBe(0);
    expect(released.output).toContain("discarded 3.");
    await waitUntil(() => receiver.deliveries.length >= 1, "the new delivery");
    await sleep(7000);
    expect(sent()).toEqual([added]);

    // Cancelled, not deleted by the release. Cleanup runs again now, and
    // removes only what was past its keeping time before the restore.
    for (const event of [events.waiting, events.retrying, events.running]) {
      expect(
        psql(
          url,
          `SELECT has_error, error->>'cancelled', completed_at IS NULL
             FROM payload_jobs WHERE input->>'eventId' = '${event}'`,
        ),
      ).toBe("t|true|t");
    }
    expect(psql(url, "SELECT count(*) FROM payload_jobs")).toBe(
      String(Number(total) - 2),
    );
  });
});
