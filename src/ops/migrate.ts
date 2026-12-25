/**
 * Applies database migrations, one runner at a time.
 *
 *   pnpm migrate [lock-timeout=<seconds>]
 *   pnpm ops:preflight     the checks only, changing nothing
 *
 * Arguments are plain words because `payload run` drops `--flags`. It also
 * ends with exit code 0, so every failure here exits or throws itself.
 */
import { getPayload, readMigrationFiles } from "payload";
import config from "../payload.config";
import { acquireMigrationLock, type SqlClient, type SqlPool } from "./lib/lock";
import { preflight, type Preflight, type Query } from "./preflight";

const DEFAULT_LOCK_TIMEOUT_SECONDS = 300;

function log(message: string): void {
  console.log(`[migrate] ${new Date().toISOString()} ${message}`);
}

function fail(message: string): never {
  log(message);
  process.exit(1);
}

function queryWith(client: SqlClient): Query {
  return async (text) => (await client.query(text)).rows;
}

function report(result: Preflight): void {
  for (const warning of result.warnings) log(`Warning: ${warning}`);
  for (const problem of result.problems) log(`Problem: ${problem}`);
}

let checkOnly = false;
let lockTimeoutSeconds = DEFAULT_LOCK_TIMEOUT_SECONDS;
for (const word of process.argv.slice(2)) {
  const timeout = /^lock-timeout=(\d+)$/.exec(word);
  if (word === "check") checkOnly = true;
  else if (timeout) lockTimeoutSeconds = Number(timeout[1]);
  else fail(`Unknown argument ${JSON.stringify(word)}.`);
}

// Stops the adapter from pushing a schema while it connects.
process.env.PAYLOAD_MIGRATING = "true";
const payload = await getPayload({ config, disableOnInit: true });
const names = (await readMigrationFiles({ payload })).map(({ name }) => name);
if (names.length === 0) fail("No migration files found.");
const { pool } = payload.db as unknown as { pool: SqlPool };

if (checkOnly) {
  const client = await pool.connect();
  await client.query("BEGIN READ ONLY");
  const result = await preflight(queryWith(client), names);
  await client.query("ROLLBACK");
  client.release();
  report(result);
  if (result.problems.length > 0)
    fail("Preflight failed. Nothing was changed.");
  log(`Preflight passed. Pending: ${result.pending.join(", ") || "none"}.`);
} else {
  const lock = await acquireMigrationLock(pool, {
    timeoutMs: lockTimeoutSeconds * 1000,
    // Without the lock another runner could start, so stop mid-migration.
    // Closing the connections rolls the open transaction back.
    onLost: () => fail("Lost the migration lock connection. Stopping."),
    log,
  });
  log("Migration lock acquired.");

  const result = await preflight(queryWith(lock.client), names);
  report(result);
  if (result.problems.length > 0)
    fail("Preflight failed. Nothing was changed.");

  // Rereads what is applied, so a runner that waited finds nothing to do.
  // A failing migration is rolled back and ends the process with code 1.
  await payload.db.migrate();

  const { rows } = await lock.client.query(
    "SELECT name, count(*)::int AS times FROM public.payload_migrations WHERE batch <> -1 GROUP BY name",
  );
  const wrong = names.filter(
    (name) => rows.find((row) => row.name === name)?.times !== 1,
  );
  if (wrong.length > 0) {
    fail(`Not recorded exactly once: ${wrong.join(", ")}.`);
  }
  log("Migrations are up to date. Releasing the migration lock.");
  await lock.release();
}
