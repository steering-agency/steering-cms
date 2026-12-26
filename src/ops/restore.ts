/**
 * Restores a backup set into an empty database and empty media storage.
 *
 *   pnpm ops:restore <set folder>
 *   pnpm ops:restore <set>.tar.age identity=<key file>
 *
 * Nothing is written until every byte of the set has been checked, the set is
 * proven to be made with this installation's PAYLOAD_SECRET and carries its own
 * name, and the target is empty. The media goes first and is read back. The database goes last, in one
 * transaction that also puts outbound delivery on hold and checks what it
 * loaded, so a database that holds anything is a finished, checked restore.
 *
 * Stop the CMS first. An interrupted restore can be run again. The database
 * must be migrated afterwards only if the CMS is newer than the set.
 *
 * `payload run` ends with exit code 0, so every failure here exits itself.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { env } from "../env";
import { HOLD_KEY, HOLD_SQL } from "../lib/outboundHold";
import { migrations } from "../migrations/index";
import {
  checkIdentity,
  checkSealed,
  RECORD,
  SEALED,
  unseal,
  type SetRecord,
} from "./lib/archive";
import {
  DUMP_FILE,
  MEDIA_FOLDER,
  verifySet,
  type Manifest,
} from "./lib/manifest";
import { configuredStore, type MediaStore } from "./lib/mediaStore";
import {
  contentSql,
  database,
  dumpToSql,
  identifier,
  literal,
  loadSql,
  query,
  SCHEMA_SQL,
  STABLE_OUTPUT,
  TABLES_SQL,
  type Database,
} from "./lib/pgTools";

const USAGE = "Usage: pnpm ops:restore <set> [identity=<key file>]";

process.umask(0o077);

function log(message: string): void {
  console.log(`[restore] ${new Date().toISOString()} ${message}`);
}

function fail(message: string): never {
  log(message);
  process.exit(1);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Refuses a set this installation or this version cannot restore exactly. */
function checkCompatible(manifest: Manifest, store: MediaStore): void {
  const known = new Set(migrations.map(({ name }) => name));
  const newer = manifest.migrations.filter((name) => !known.has(name));
  if (newer.length > 0) {
    throw new Error(
      `The backup was made by a newer version (${manifest.cms.version}). Restore it with that version. Unknown here: ${newer.join(", ")}.`,
    );
  }
  if (manifest.settings.storage !== store.kind) {
    throw new Error(
      `The backup holds media from ${manifest.settings.storage} storage, and this installation uses ${store.kind} storage. Restore into the same kind.`,
    );
  }
}

/** The database must exist, hold nothing and have nobody else connected. */
async function checkTargetDatabase(
  db: Database,
  manifest: Manifest,
): Promise<void> {
  const major = Math.floor(
    Number(await query(db, "SHOW server_version_num")) / 10_000,
  );
  if (major !== manifest.postgres.major) {
    throw new Error(
      `The backup is from Postgres ${manifest.postgres.major}, and this server is ${major}.`,
    );
  }
  const own = `n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'`;
  const objects = await query(
    db,
    `SELECT (SELECT count(*) FROM pg_namespace n WHERE ${own} AND n.nspname <> 'public')
       + (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE ${own})
       + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE ${own})
       + (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE ${own})
       + (SELECT count(*) FROM pg_largeobject_metadata)`,
  );
  if (objects !== "0") {
    throw new Error(
      "The database is not empty. Restore only into a new, empty database.",
    );
  }
  // A session of a previous step can take a moment to disappear.
  for (let attempt = 1; ; attempt += 1) {
    const others = await query(
      db,
      `SELECT count(*) FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND (backend_type IS NULL OR backend_type = 'client backend')`,
    );
    if (others === "0") return;
    if (attempt === 5) {
      throw new Error(
        `${others} other connection(s) to the database. Stop the CMS and everything else that uses it.`,
      );
    }
    await sleep(500);
  }
}

async function digestOf(store: MediaStore, key: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(await store.read(key), hash);
  return hash.digest("hex");
}

/**
 * The files still to be written. A file that is already there and identical is
 * kept, so an interrupted restore can be repeated. Anything else in the target
 * stops the restore.
 */
async function checkTargetMedia(
  store: MediaStore,
  manifest: Manifest,
): Promise<Manifest["media"]> {
  await store.cleanUp(manifest.media.map((file) => file.key));
  const present = new Set(await store.list());
  const wanted = new Set(manifest.media.map((file) => file.key));
  const unknown = [...present].filter((key) => !wanted.has(key));
  if (unknown.length > 0) {
    throw new Error(
      `The media target (${store.where}) holds ${unknown.length} file(s) that are not in this backup, for example ${unknown[0]}. Restore only into empty storage.`,
    );
  }
  const missing: Manifest["media"] = [];
  for (const file of manifest.media) {
    if (!present.has(file.key)) missing.push(file);
    else if ((await digestOf(store, file.key)) !== file.sha256) {
      throw new Error(
        `The media target (${store.where}) holds a different ${file.key}. Restore only into empty storage.`,
      );
    }
  }
  return missing;
}

/**
 * Statements run at the end of the loading transaction. Any difference from
 * what the backup recorded raises an error, and nothing is loaded.
 */
function checks(manifest: Manifest): string {
  const unless = (condition: string, message: string) =>
    `  IF ${condition} THEN\n    RAISE EXCEPTION 'restore check failed: %', ${literal(message)};\n  END IF;`;
  const tables = Object.keys(manifest.tables);
  for (const table of tables) identifier(table);
  const lines = [
    ...STABLE_OUTPUT.map((setting) => `  ${setting};`),
    unless(
      `(SELECT pg_catalog.string_agg(name, ',' ORDER BY name COLLATE "C") FROM (${TABLES_SQL}) AS found) IS DISTINCT FROM ${literal([...tables].sort().join(","))}`,
      "the set of tables differs",
    ),
    ...tables.map((table) => {
      const { rows, digest } = manifest.tables[table]!;
      return unless(
        `(SELECT (rows, digest) IS DISTINCT FROM (${Number(rows)}::bigint, ${literal(digest)}::text) FROM (${contentSql(table, HOLD_KEY)}) AS content)`,
        `table ${table} differs`,
      );
    }),
    unless(
      `(${SCHEMA_SQL}) IS DISTINCT FROM ${literal(manifest.schemaDigest)}`,
      "the schema differs",
    ),
    unless(
      `(SELECT pg_catalog.string_agg(name, ',' ORDER BY name) FROM public.payload_migrations WHERE batch <> -1) IS DISTINCT FROM ${literal(manifest.migrations.join(","))}`,
      "the migration list differs",
    ),
    unless(
      `NOT EXISTS (SELECT 1 FROM public.payload_kv WHERE key = ${literal(HOLD_KEY)})`,
      "the hold is missing",
    ),
    // A sequence behind its table would make new rows collide with old ones.
    `  FOR target IN
    SELECT c.relname AS table_name, a.attname AS column_name,
           pg_catalog.pg_get_serial_sequence(pg_catalog.format('public.%I', c.relname), a.attname) AS sequence
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
  LOOP
    CONTINUE WHEN target.sequence IS NULL;
    EXECUTE pg_catalog.format('SELECT COALESCE(max(%I), 0) FROM public.%I', target.column_name, target.table_name) INTO highest;
    EXECUTE pg_catalog.format('SELECT CASE WHEN is_called THEN last_value ELSE last_value - 1 END FROM %s', target.sequence) INTO used;
    IF used < highest THEN
      RAISE EXCEPTION 'restore check failed: the ID sequence of % is behind', target.table_name;
    END IF;
  END LOOP;`,
  ];
  return `DO $restore_checks$
DECLARE
  target record;
  highest bigint;
  used bigint;
BEGIN
${lines.join("\n")}
END
$restore_checks$;`;
}

/**
 * The folder of the set, decrypted first if it is encrypted, and the record
 * beside it, if there is one.
 */
async function openSet(
  source: string,
  identity: string | undefined,
  work: string,
): Promise<{ folder: string; record?: SetRecord }> {
  if (!source.endsWith(SEALED)) return { folder: source };
  if (!identity) {
    throw new Error("This set is encrypted. Give identity=<key file>.");
  }
  const record = existsSync(`${source}${RECORD}`)
    ? await checkSealed(source)
    : undefined;
  log("Decrypting.");
  return { folder: await unseal(source, identity, work), record };
}

const [source, option, ...extra] = process.argv.slice(2);
const identity = option?.startsWith("identity=")
  ? option.slice("identity=".length)
  : undefined;
if (!source || extra.length || (option !== undefined && !identity)) fail(USAGE);

let work: string | undefined;
try {
  const store = configuredStore(env);
  const db = database(env.DATABASE_URI);
  work = await mkdtemp(path.join(tmpdir(), "cms-restore-"));
  const { folder, record } = await openSet(
    path.resolve(source),
    identity && path.resolve(identity),
    work,
  );

  log("Checking every file of the set.");
  const manifest = await verifySet(folder, { secret: env.PAYLOAD_SECRET });
  checkIdentity(manifest, folder, record);
  checkCompatible(manifest, store);
  log(
    `Set ${manifest.name} from ${manifest.takenAt}, version ${manifest.cms.version}.`,
  );
  if (manifest.settings.instanceId !== env.CMS_INSTANCE_ID) {
    log(
      `Warning: the backup is from instance ${manifest.settings.instanceId}, and this one is ${env.CMS_INSTANCE_ID}.`,
    );
  }

  await checkTargetDatabase(db, manifest);
  const missing = await checkTargetMedia(store, manifest);

  // Converted before anything is written, so a bad dump changes nothing.
  const sql = path.join(work, "restore.sql");
  await dumpToSql(path.join(folder, DUMP_FILE), sql);
  await appendFile(sql, `\n${HOLD_SQL}\n${checks(manifest)}\n`);

  log(
    `Writing ${missing.length} of ${manifest.media.length} media files to ${store.where}.`,
  );
  for (const file of missing) {
    await store.write(
      file.key,
      path.join(folder, MEDIA_FOLDER, file.key),
      file.type,
    );
  }
  log("Reading the media back.");
  for (const file of manifest.media) {
    if ((await digestOf(store, file.key)) !== file.sha256) {
      throw new Error(`The written file differs from the backup: ${file.key}`);
    }
  }

  await checkTargetDatabase(db, manifest);
  log("Loading the database in one transaction.");
  await loadSql(db, sql);

  log(
    "Restored and checked. Outbound delivery is on hold: nothing is sent until `pnpm ops:jobs release`.",
  );
  log(
    `Review users and API tokens that were disabled after ${manifest.takenAt}: the restore brought them back.`,
  );
} catch (error) {
  process.exitCode = 1;
  log(
    `Restore failed. ${error instanceof Error ? error.message : "Unknown error."}`,
  );
  log("The database was not changed.");
} finally {
  if (work) await rm(work, { recursive: true, force: true });
}
// `payload run` would otherwise end with exit code 0.
if (process.exitCode) process.exit(process.exitCode);
