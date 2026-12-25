import { spawn } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATION_LOCK_KEY } from "../../src/ops/lib/lock";
import { preflight } from "../../src/ops/preflight";
import {
  admin,
  cleanUp,
  createDatabase,
  createProject,
  databaseUrl,
  dump,
  migrate,
  psql,
  start,
} from "./helpers";

const PROBE = "29990101_000000_ops_probe";

/** Inserts one row, then stays inside its transaction for a while. */
const probeMigration = (body = "") => `
import { sql, type MigrateUpArgs } from "@payloadcms/db-postgres";

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql\`INSERT INTO ops_probe DEFAULT VALUES\`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
  ${body}
}

export async function down(): Promise<void> {}
`;

describe("locked migrations", () => {
  let plain: string;
  let probe: string;
  let template: string;

  beforeAll(async () => {
    plain = createProject();
    probe = createProject({ add: { [PROBE]: probeMigration() } });
    // Migrated once, then copied for each test.
    const database = createDatabase();
    const result = await migrate(plain, database.url).done;
    expect(result.code, result.output).toBe(0);
    psql(database.url, "CREATE TABLE ops_probe (id serial)");
    template = database.name;
  });

  afterAll(cleanUp);

  const probeRows = (url: string) =>
    Number(psql(url, "SELECT count(*) FROM ops_probe"));
  const records = (url: string, name = PROBE) =>
    Number(
      psql(
        url,
        `SELECT count(*) FROM payload_migrations WHERE name = '${name}'`,
      ),
    );
  const lockHolder = (url: string) =>
    psql(
      url,
      `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted
         AND objid = ${MIGRATION_LOCK_KEY} AND objsubid = 1
         AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
    );
  const timeOf = (output: string, message: string) => {
    const line = output.split("\n").find((entry) => entry.includes(message));
    expect(line, output).toBeDefined();
    return Date.parse(line!.split(" ")[1]!);
  };

  it("applies every migration once, and a rerun changes nothing", async () => {
    const { url } = createDatabase(template);
    const before = dump(url);
    const rerun = await migrate(plain, url).done;
    expect(rerun.code, rerun.output).toBe(0);
    expect(dump(url)).toBe(before);
    expect(
      psql(
        url,
        "SELECT count(*) - count(DISTINCT name) FROM payload_migrations",
      ),
    ).toBe("0");
  });

  it("runs a migration once when two runners start together", async () => {
    const { url } = createDatabase(template);
    const runs = [migrate(probe, url), migrate(probe, url)];
    const results = await Promise.all(runs.map((run) => run.done));

    for (const result of results) expect(result.code, result.output).toBe(0);
    expect(probeRows(url)).toBe(1);
    expect(records(url)).toBe(1);

    const times = results.map(({ output }) => ({
      acquired: timeOf(output, "Migration lock acquired"),
      released: timeOf(output, "Releasing the migration lock"),
    }));
    times.sort((a, b) => a.acquired - b.acquired);
    expect(times[1]!.acquired).toBeGreaterThanOrEqual(times[0]!.released);
    expect(results.some(({ output }) => output.includes("Waiting."))).toBe(
      true,
    );
  });

  // Shows that the test above can see the fault it guards against.
  it("control: unlocked `payload migrate` runs the same migration twice", async () => {
    const { url } = createDatabase(template);
    const runs = [
      start(probe, url, ["migrate"]),
      start(probe, url, ["migrate"]),
    ];
    await Promise.all(runs.map((run) => run.done));
    expect(probeRows(url)).toBe(2);
    expect(records(url)).toBe(2);
  });

  it("lets a waiting runner finish when the first is killed mid-migration", async () => {
    const { url } = createDatabase(template);
    const first = migrate(probe, url);
    await first.waitFor(`Migrating: ${PROBE}`);
    const second = migrate(probe, url);
    await second.waitFor("Waiting.");
    first.kill();

    const result = await second.done;
    expect(result.code, result.output).toBe(0);
    expect((await first.done).code).not.toBe(0);
    expect(probeRows(url)).toBe(1);
    expect(records(url)).toBe(1);
  });

  it("stops at once when only the lock connection is lost", async () => {
    const { url } = createDatabase(template);
    const run = migrate(probe, url);
    await run.waitFor(`Migrating: ${PROBE}`);
    psql(url, `SELECT pg_terminate_backend(${lockHolder(url)})`);

    const result = await run.done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("Lost the migration lock connection");
    expect(result.output).not.toContain(`Migrated:  ${PROBE}`);
    expect(probeRows(url)).toBe(0);
    expect(records(url)).toBe(0);

    const retry = await migrate(probe, url).done;
    expect(retry.code, retry.output).toBe(0);
    expect(probeRows(url)).toBe(1);
  });

  it("rolls a failing migration back and succeeds on a later run", async () => {
    const { url } = createDatabase(template);
    const broken = createProject({
      add: { [PROBE]: probeMigration('throw new Error("ops probe failure");') },
    });
    const result = await migrate(broken, url).done;
    expect(result.code, result.output).toBe(1);
    expect(probeRows(url)).toBe(0);
    expect(records(url)).toBe(0);
    expect(lockHolder(url)).toBe("");

    const retry = await migrate(probe, url).done;
    expect(retry.code, retry.output).toBe(0);
    expect(probeRows(url)).toBe(1);
    expect(records(url)).toBe(1);
  });

  it("gives up after the time limit and names the session holding the lock", async () => {
    const { url } = createDatabase(template);
    const holder = spawn("psql", ["-X", "-q", "-d", url], {
      stdio: ["pipe", "ignore", "inherit"],
    });
    try {
      holder.stdin.write(`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY});\n`);
      while (lockHolder(url) === "") {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const pid = lockHolder(url);
      const result = await migrate(probe, url, "lock-timeout=3").done;
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain(
        "Timed out waiting for the migration lock",
      );
      expect(result.output).toContain(`session ${pid} `);
      expect(records(url)).toBe(0);
    } finally {
      holder.stdin.end();
    }
  });

  it("refuses a wrong database name without creating the database", async () => {
    const missing = "ops_does_not_exist";
    for (const command of [["run", "src/ops/migrate.ts"], ["migrate"]]) {
      const result = await start(plain, databaseUrl(missing), command).done;
      expect(result.code, result.output).not.toBe(0);
      expect(result.output).toContain("does not exist");
    }
    expect(
      admin(`SELECT count(*) FROM pg_database WHERE datname = '${missing}'`),
    ).toBe("0");
  });

  it("refuses an unreachable database and invalid settings", async () => {
    const unreachable = await migrate(plain, "postgres://cms@127.0.0.1:1/cms")
      .done;
    expect(unreachable.code, unreachable.output).not.toBe(0);

    const { url } = createDatabase(template);
    const invalid = await start(plain, url, ["run", "src/ops/migrate.ts"], {
      PAYLOAD_SECRET: "short",
    }).done;
    expect(invalid.code, invalid.output).not.toBe(0);
    expect(invalid.output).toContain("Invalid environment configuration");
  });

  it("refuses a database changed by development mode, without prompting", async () => {
    const { url } = createDatabase(template);
    psql(
      url,
      "INSERT INTO payload_migrations (name, batch) VALUES ('dev', -1)",
    );
    const result = await migrate(probe, url).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("development mode");
    expect(records(url)).toBe(0);
  });

  it("refuses diverged history, and accepts a newer database", async () => {
    const { url } = createDatabase(template);
    psql(
      url,
      "INSERT INTO payload_migrations (name, batch) VALUES ('29980101_000000_unknown', 9)",
    );
    const diverged = await migrate(probe, url).done;
    expect(diverged.code, diverged.output).toBe(1);
    expect(diverged.output).toContain("diverged");
    expect(records(url)).toBe(0);

    // The same database seen by a version with nothing pending: a rollback.
    const older = await migrate(plain, url).done;
    expect(older.code, older.output).toBe(0);
    expect(older.output).toContain("newer migrations");
  });

  it("checks without changing anything", async () => {
    const { url } = createDatabase(template);
    const before = dump(url);
    const result = await migrate(probe, url, "check").done;
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain(`Pending: ${PROBE}`);
    expect(dump(url)).toBe(before);
  });

  it("refuses Postgres below 16", async () => {
    const result = await preflight(async () => [{ version: 150_000 }], []);
    expect(result.problems).toEqual(["Postgres 16 or newer is required."]);
  });
});
