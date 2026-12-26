/**
 * Job recovery must never take a job back from a runner that is still working
 * on it. Two server processes share each database, so a job returned to
 * waiting too early would be delivered a second time by the other one.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  addHarness,
  cleanUp,
  createDatabase,
  createProject,
  harnessResult,
  migrate,
  psql,
  script,
  serve,
  start,
  waitUntil,
} from "./helpers";
import { startReceiver, type Receiver } from "./receiver";

// Runs outside production, where a receiver on this machine is allowed.
const RUNNER = { NODE_ENV: "test" };

describe("job recovery", () => {
  let project: string;
  let template: string;
  const receivers: Receiver[] = [];
  const servers: { kill: () => void; done: Promise<unknown> }[] = [];

  beforeAll(async () => {
    project = addHarness(createProject());
    const database = createDatabase();
    const result = await migrate(project, database.url).done;
    expect(result.code, result.output).toBe(0);
    template = database.name;
  });

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      server.kill();
      await server.done;
    }
    for (const receiver of receivers.splice(0)) receiver.close();
  });

  afterAll(cleanUp);

  const seed = async (delayMs: number | null, jobs = 1, status = 204) => {
    const receiver = await startReceiver(delayMs, status);
    receivers.push(receiver);
    const url = createDatabase(template).url;
    const run = await start(
      project,
      url,
      ["run", "src/ops-harness.ts", `seed=${receiver.url}`, `jobs=${jobs}`],
      RUNNER,
    ).done;
    expect(run.code, run.output).toBe(0);
    const { eventIds } = harnessResult<{ eventIds: string[] }>(run.output);
    return { url, receiver, eventIds };
  };

  const runner = async (
    url: string,
    env: Record<string, string> = {},
    words: string[] = [],
  ) => {
    const server = await serve(project, url, { ...RUNNER, ...env }, words);
    servers.push(server);
    return server;
  };

  const command = (
    url: string,
    name: string,
    env: Record<string, string> = {},
  ) => script(project, url, "ops/jobs", [name], "", { ...RUNNER, ...env }).done;

  const count = (url: string, where: string) =>
    Number(psql(url, `SELECT count(*) FROM payload_jobs WHERE ${where}`));
  const succeeded = (url: string) =>
    count(
      url,
      "completed_at IS NOT NULL AND has_error IS NOT TRUE AND processing IS NOT TRUE",
    );

  /** Jobs that were sent but are neither running nor finished: taken back. */
  const takenBack = (url: string, sent: number) =>
    sent - count(url, "processing OR completed_at IS NOT NULL");

  /**
   * Runs the command over and over while every job is being delivered, and
   * returns what was seen.
   */
  const recoverRepeatedly = async (
    url: string,
    receiver: Receiver,
    jobs: number,
    env: Record<string, string>,
  ) => {
    await waitUntil(
      () => receiver.deliveries.length >= jobs,
      "every delivery to start",
    );
    const outputs: string[] = [];
    let commandsDuringDelivery = 0;
    let worst = 0;
    while (receiver.deliveries.some((d) => d.answeredAt === null)) {
      worst = Math.max(worst, takenBack(url, jobs));
      const result = await command(url, "release-stuck", env);
      expect(result.code, result.output).toBe(0);
      outputs.push(result.output);
      if (receiver.deliveries.some((d) => d.answeredAt === null)) {
        commandsDuringDelivery += 1;
      }
    }
    await waitUntil(() => succeeded(url) === jobs, "every job to succeed");
    return { outputs, commandsDuringDelivery, worst };
  };

  const expectUntouched = (
    seen: Awaited<ReturnType<typeof recoverRepeatedly>>,
    receiver: Receiver,
    eventIds: string[],
    url: string,
  ) => {
    expect(seen.worst, "a running job was returned to waiting").toBe(0);
    for (const output of seen.outputs) {
      expect(output).toContain("Returned 0 interrupted job(s)");
    }
    expect(receiver.deliveries.map((d) => d.eventId).sort()).toEqual(
      [...eventIds].sort(),
    );
    expect(count(url, "total_tried = 1")).toBe(eventIds.length);
  };

  it("leaves a delivery alone that answers just inside the timeout", async () => {
    const env = { WEBHOOK_TIMEOUT_MS: "30000" };
    const { url, receiver, eventIds } = await seed(26_000);
    await runner(url, env, ["maintenance=200"]);
    await runner(url, env, ["maintenance=200"]);

    const seen = await recoverRepeatedly(url, receiver, 1, env);

    expect(seen.commandsDuringDelivery).toBeGreaterThanOrEqual(2);
    expectUntouched(seen, receiver, eventIds, url);
  });

  it("leaves a full batch of 20 slow deliveries alone", async () => {
    const env = { WEBHOOK_TIMEOUT_MS: "30000" };
    const { url, receiver, eventIds } = await seed(20_000, 20);
    await runner(url, env, ["maintenance=200"]);
    await runner(url, env, ["maintenance=200"]);

    const seen = await recoverRepeatedly(url, receiver, 20, env);

    expect(receiver.peak()).toBe(20);
    expect(seen.commandsDuringDelivery).toBeGreaterThanOrEqual(1);
    expectUntouched(seen, receiver, eventIds, url);
  });

  it("keeps the 15 minute limit when two servers have different timeouts", async () => {
    const long = { WEBHOOK_TIMEOUT_MS: "120000" };
    const short = { WEBHOOK_TIMEOUT_MS: "5000" };
    const { url, receiver, eventIds } = await seed(null);
    await runner(url, long, ["maintenance=200"]);
    await waitUntil(() => receiver.deliveries.length === 1, "the delivery");
    // Started last, so its setting is the one recorded.
    await runner(url, short, ["maintenance=200"]);
    expect(
      psql(
        url,
        "SELECT data->>'webhookTimeoutMs' FROM payload_kv WHERE key = 'cms:job-settings'",
      ),
    ).toBe("5000");

    psql(
      url,
      "UPDATE payload_jobs SET updated_at = now() - interval '10 minutes' WHERE processing",
    );
    // Many timer passes of both servers, and the command.
    await new Promise((resolve) => setTimeout(resolve, 3000));
    for (const env of [short, long]) {
      const released = await command(url, "release-stuck", env);
      expect(released.output).toContain("Returned 0 interrupted job(s)");
      expect(released.output).toContain("Marked 0 job(s) failed");
    }
    const plan = await command(url, "plan", short);
    expect(plan.output).toContain(
      "interrupted (running for over 15 minutes) 0",
    );
    expect(count(url, "processing AND total_tried = 0")).toBe(1);

    receiver.deliveries[0]!.answer();
    await waitUntil(() => succeeded(url) === 1, "the job to succeed");
    expect(receiver.deliveries.map((d) => d.eventId)).toEqual(eventIds);
  });

  /**
   * Ages the running job, then holds its row until both servers' timers and the
   * command are all waiting to take it back.
   */
  const contend = (url: string) =>
    promisify(execFile)("psql", [
      "-X",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      "-d",
      url,
      "-c",
      `DO $$
       BEGIN
         UPDATE payload_jobs SET updated_at = now() - interval '16 minutes'
          WHERE processing;
         COMMIT;
         PERFORM 1 FROM payload_jobs WHERE processing FOR UPDATE;
         FOR i IN 1..600 LOOP
           PERFORM pg_stat_clear_snapshot();
           IF (SELECT count(*) FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'
                  AND query LIKE 'UPDATE public.payload_jobs AS j%') >= 3 THEN
             RETURN;
           END IF;
           PERFORM pg_sleep(0.1);
         END LOOP;
         RAISE EXCEPTION 'the recoveries did not meet';
       END $$`,
    ]);

  const lines = (text: string, part: string) => text.split(part).length - 1;

  it("counts each real interruption once across processes, then gives up", async () => {
    const { url, receiver, eventIds } = await seed(null);
    // Two servers that only do maintenance, and run no job themselves.
    const idle = { CMS_JOBS_AUTORUN: "false" };
    const first = await runner(url, idle, ["maintenance=200"]);
    const second = await runner(url, idle, ["maintenance=200"]);
    const commands: string[] = [];

    for (let round = 1; round <= 6; round += 1) {
      // A third server takes the job and is killed while delivering it.
      const worker = await runner(url);
      await waitUntil(
        () => receiver.deliveries.length === round,
        `delivery ${round}`,
      );
      worker.kill();
      await worker.done;
      expect(count(url, "processing")).toBe(1);

      const [, released] = await Promise.all([
        contend(url),
        command(url, "release-stuck"),
      ]);
      expect(released.code, released.output).toBe(0);
      commands.push(released.output);
      await waitUntil(() => count(url, "processing") === 0, "the release");
      expect(count(url, `total_tried = ${round}`)).toBe(1);
      expect(count(url, "has_error")).toBe(round === 6 ? 1 : 0);
    }

    expect(
      count(
        url,
        "has_error AND error->>'name' = 'JobInterrupted' AND completed_at IS NULL",
      ),
    ).toBe(1);
    const output = [first.output(), second.output(), ...commands].join("\n");
    expect(lines(output, "Job failed: interrupted too many times")).toBe(1);
    expect(output).toContain(eventIds[0]);

    // Given up: a server that runs jobs leaves it alone.
    await runner(url);
    await new Promise((resolve) => setTimeout(resolve, 7000));
    expect(receiver.deliveries.map((d) => d.eventId)).toEqual(
      Array(6).fill(eventIds[0]),
    );
  }, 300_000);

  it("leaves every delivery retry to a job that was interrupted", async () => {
    const { url, receiver, eventIds } = await seed(0, 1, 500);
    // As if it had been returned as often as a job can be.
    psql(url, "UPDATE payload_jobs SET total_tried = 5");
    await runner(url);
    await waitUntil(
      () => count(url, "has_error") === 1,
      "the final failure",
      120_000,
    );

    expect(receiver.deliveries.map((d) => d.eventId)).toEqual(
      Array(4).fill(eventIds[0]),
    );
    // Failed by its delivery, not given up as interrupted.
    expect(psql(url, "SELECT error->>'message' FROM payload_jobs")).toBe(
      "Webhook endpoint responded with HTTP 500",
    );
    expect(count(url, "total_tried = 9")).toBe(1);
    expect(
      psql(url, "SELECT count(*) FROM payload_jobs_log WHERE state = 'failed'"),
    ).toBe("4");
  });

  it("does not send again a job whose success is already logged", async () => {
    const { url, receiver } = await seed(0);
    const first = await runner(url);
    await waitUntil(() => succeeded(url) === 1, "the job to succeed");
    first.kill();
    await first.done;

    // As if the server had stopped between logging the success and finishing
    // the job, with a job already past the interruption limit.
    psql(
      url,
      `UPDATE payload_jobs SET processing = true, completed_at = NULL,
              total_tried = 9, updated_at = now() - interval '16 minutes'`,
    );
    await runner(url);
    await waitUntil(() => succeeded(url) === 1, "the job to finish");

    expect(receiver.deliveries).toHaveLength(1);
    expect(count(url, "total_tried = 11")).toBe(1);
  });

  it("counts without changing anything, and prunes on request", async () => {
    const url = createDatabase(template).url;
    psql(
      url,
      `INSERT INTO payload_jobs
         (task_slug, input, processing, completed_at, has_error, updated_at, created_at)
       SELECT 'revalidateSite', '{}', false,
              CASE WHEN kind = 'succeeded' THEN now() - age END,
              kind = 'failed', now() - age, now() - age
         FROM (VALUES ('succeeded', interval '31 days'),
                      ('succeeded', interval '1 day'),
                      ('failed', interval '91 days'),
                      ('failed', interval '89 days'),
                      ('waiting', interval '400 days')) AS jobs (kind, age)`,
    );

    const plan = await command(url, "plan");
    expect(plan.code, plan.output).toBe(0);
    expect(plan.output).toContain(
      "waiting 1, running 0, failed or cancelled 2, succeeded 2",
    );
    expect(plan.output).toContain(
      "past keeping time: 1 succeeded (30 days), 1 failed or cancelled (90 days)",
    );
    expect(count(url, "true")).toBe(5);

    // Two at once are harmless.
    const pruned = await Promise.all([
      command(url, "prune"),
      command(url, "prune"),
    ]);
    for (const result of pruned) expect(result.code, result.output).toBe(0);
    expect(count(url, "true")).toBe(3);

    const unknown = await command(url, "delete-everything");
    expect(unknown.code, unknown.output).toBe(1);
    expect(unknown.output).toContain("Usage:");
    expect(count(url, "true")).toBe(3);
  });

  it("control: a limit below the delivery time is detected", async () => {
    const env = { WEBHOOK_TIMEOUT_MS: "30000" };
    const { url, receiver, eventIds } = await seed(15_000);
    await runner(url, env, ["maintenance=200", "limit=2000"]);
    await runner(url, env, ["maintenance=200", "limit=2000"]);

    // The same checks as above, which must now fail.
    await waitUntil(
      () => receiver.deliveries.length >= 2,
      "the job to be delivered again while still being delivered",
    );
    expect(receiver.deliveries[0]!.answeredAt).toBeNull();
    expect(receiver.deliveries[1]!.eventId).toBe(eventIds[0]);
    expect(() =>
      expect(receiver.deliveries.map((d) => d.eventId)).toEqual(eventIds),
    ).toThrow();
  });

  it("delivers again, with the same event ID, after the server is killed", async () => {
    const { url, receiver, eventIds } = await seed(null);
    const first = await runner(url);
    await waitUntil(() => receiver.deliveries.length === 1, "the delivery");
    first.kill();
    await first.done;
    expect(count(url, "processing")).toBe(1);

    // Restarted at once, the job is too recent to be taken back.
    const second = await runner(url);
    await new Promise((resolve) => setTimeout(resolve, 7000));
    expect(receiver.deliveries).toHaveLength(1);
    second.kill();
    await second.done;

    // Past the limit, a starting server takes it back and delivers it.
    psql(
      url,
      "UPDATE payload_jobs SET updated_at = now() - interval '16 minutes' WHERE processing",
    );
    await runner(url);
    await waitUntil(() => receiver.deliveries.length === 2, "the redelivery");
    receiver.deliveries[1]!.answer();
    await waitUntil(() => succeeded(url) === 1, "the job to succeed");
    expect(receiver.deliveries.map((d) => d.eventId)).toEqual([
      ...eventIds,
      ...eventIds,
    ]);
  });
});
