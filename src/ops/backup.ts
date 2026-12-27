/**
 * Backs up the database and the media it names, as one set in BACKUP_DIR.
 *
 *   pnpm ops:backup                 a scheduled backup
 *   pnpm ops:backup upgrade         the same, marked as made before an upgrade
 *   pnpm ops:backup upgraded        records that the upgrade succeeded
 *   pnpm ops:backup status [dir]    fails unless the newest verified off-host
 *                                   set is at most 13 hours old
 *   pnpm ops:backup prune           deletes the sets retention no longer keeps
 *
 * With BACKUP_AGE_RECIPIENT set, the set is encrypted and the plain folder is
 * removed. With BACKUP_COPY_DIR set too, the encrypted set is copied there and
 * the copy read back. A set that is not encrypted must not leave the host.
 *
 * The dump, the row counts and the list of files all come from one database
 * snapshot, so editing can go on. A file that is missing or removed, or that
 * changed after the snapshot, is tried once more with a new snapshot; then the
 * backup fails.
 * The set holds password hashes and site secrets: protect it.
 *
 * `payload run` ends with exit code 0, so every failure here exits itself.
 */
import { createHash } from "node:crypto";
import { createWriteStream, readFileSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { getPayload } from "payload";
import { env } from "../env";
import { HOLD_KEY } from "../lib/outboundHold";
import config from "../payload.config";
import { copySealed, listSets, RECORD, seal, SEALED } from "./lib/archive";
import {
  DUMP_FILE,
  FORMAT,
  MANIFEST_FILE,
  MEDIA_FOLDER,
  NAME_PATTERN,
  PARTIAL,
  secretFingerprint,
  setName,
  sha256File,
  signManifest,
  verifySet,
  writeSums,
  type Label,
  type Manifest,
  type MediaFile,
  type TableContent,
} from "./lib/manifest";
import { configuredStore, mediaKey, type MediaStore } from "./lib/mediaStore";
import {
  contentSql,
  database,
  dumpDatabase,
  SCHEMA_SQL,
  STABLE_OUTPUT,
  TABLES_SQL,
  toolVersion,
} from "./lib/pgTools";
import { setsToDelete, STALE_HOURS } from "./lib/retention";

const USAGE =
  "Usage: pnpm ops:backup [upgrade | upgraded | status [dir] | prune]";
/** Whether the last backup succeeded; pruning needs to know. */
const LAST_RUN = ".last-run.json";
const UPGRADES = ".upgrades.json";
const BACKUP_LOCK_KEY = 4_206_202;
const ATTEMPTS = 2;
const RETRY_PAUSE_MS = 2000;
const OPEN_TRANSACTION_WAIT_MS = 60_000;

process.umask(0o077);

function log(message: string): void {
  console.log(`[backup] ${new Date().toISOString()} ${message}`);
}

function fail(message: string): never {
  log(message);
  process.exit(1);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The media changed while it was being copied. Worth one more try. */
class Changed extends Error {}

type Row = Record<string, unknown>;
type Client = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Row[] }>;
  on: (event: "error", listener: () => void) => unknown;
  release: (destroy?: boolean) => void;
};
type Pool = {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Row[] }>;
  connect: () => Promise<Client>;
};

/** The media rows, with the filename and size of every generated size. */
async function mediaQuery(db: Client | Pool): Promise<string> {
  const { rows } = await db.query(
    `SELECT column_name::text AS name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'media'
        AND column_name ~ '^sizes_[a-z0-9_]+_filename$'
      ORDER BY 1`,
  );
  const sizes = rows.flatMap(({ name }) => {
    const size = String(name).replace(/_filename$/, "_filesize");
    return [`"${String(name)}"`, `"${size}"::text AS "${size}"`];
  });
  return `SELECT id, extract(epoch FROM updated_at)::text AS updated_at, filename,
      filesize::text AS filesize, prefix, _objectkey
      ${sizes.map((column) => `, ${column}`).join("")}
    FROM public.media ORDER BY id`;
}

/** Every file the rows name, with its recorded size. */
function expectedFiles(
  rows: Row[],
  kind: MediaStore["kind"],
): Map<string, number> {
  const files = new Map<string, number>();
  for (const row of rows) {
    if (!row.filename) throw new Error(`Media ${String(row.id)} has no file.`);
    const names: [unknown, unknown][] = [[row.filename, row.filesize]];
    for (const [column, value] of Object.entries(row)) {
      if (!/^sizes_.+_filename$/.test(column) || !value) continue;
      names.push([value, row[column.replace(/_filename$/, "_filesize")]]);
    }
    for (const [filename, size] of names) {
      const key = mediaKey(
        {
          filename: String(filename),
          prefix: row.prefix as string | null,
          objectKey: row._objectkey as string | null,
        },
        kind,
        env.instancePrefix,
      );
      files.set(key, Number(size));
    }
  }
  return files;
}

/**
 * Size and change time of every file. Both come from the store's own clock, so
 * comparing two readings does not depend on any other clock being right.
 */
async function stamps(
  store: MediaStore,
  files: Map<string, number>,
): Promise<Map<string, { stamp: string; type: string | null }>> {
  const found = new Map<string, { stamp: string; type: string | null }>();
  for (const [key, size] of files) {
    const stored = await store.head(key);
    if (!stored) throw new Changed(`A file is missing: ${key}`);
    if (stored.size !== size) {
      throw new Changed(
        `A file differs from its record: ${key} has ${stored.size} bytes, recorded ${size}.`,
      );
    }
    found.set(key, {
      stamp: `${stored.size} ${stored.modifiedAt}`,
      type: stored.type,
    });
  }
  return found;
}

async function copyFileToSet(
  store: MediaStore,
  key: string,
  size: number,
  type: string | null,
  folder: string,
): Promise<MediaFile> {
  const target = path.join(folder, MEDIA_FOLDER, key);
  await mkdir(path.dirname(target), { recursive: true });
  const hash = createHash("sha256");
  let copied = 0;
  try {
    await pipeline(
      await store.read(key),
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk);
          copied += chunk.length;
          done(null, chunk);
        },
      }),
      createWriteStream(target),
    );
  } catch (error) {
    // Replacing or deleting media removes its files: the store says whether
    // that happened. Any other failure, and one it cannot answer, stands.
    const removed = await store.head(key).then(
      (found) => found === null,
      () => false,
    );
    if (removed) {
      throw new Changed(`A file was removed during the backup: ${key}`);
    }
    throw error;
  }
  if (copied !== size) throw new Changed(`A file changed while read: ${key}`);
  return { key, size, sha256: hash.digest("hex"), type };
}

/**
 * Waits for every transaction that was open at the snapshot to end. One of them
 * may have written a file whose record it has not committed yet.
 */
async function waitForOpenTransactions(pool: Pool, takenAt: number) {
  const deadline = Date.now() + OPEN_TRANSACTION_WAIT_MS;
  for (;;) {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS open FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid()
          AND (backend_type IS NULL OR backend_type = 'client backend')
          AND xact_start < to_timestamp($1)`,
      [takenAt],
    );
    if (Number(rows[0]!.open) === 0) return;
    if (Date.now() >= deadline) {
      throw new Error(
        "A transaction stayed open for too long, so the media cannot be checked. End it, or stop the CMS, and run the backup again.",
      );
    }
    await sleep(500);
  }
}

/** One attempt: a snapshot, its dump and files, written into `folder`. */
async function writeSet(
  pool: Pool,
  store: MediaStore,
  folder: string,
  name: (takenAt: Date) => string,
  label: Label,
): Promise<Manifest> {
  const db = database(env.DATABASE_URI);
  const snapshot = await pool.connect();
  let facts: Omit<Manifest, "name" | "media" | "database">;
  let at: number;
  let rows: Row[];
  let mediaSql: string;
  let files: Map<string, number>;
  let first: Awaited<ReturnType<typeof stamps>>;
  try {
    await snapshot.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    for (const setting of STABLE_OUTPUT) await snapshot.query(setting);
    const one = async (sql: string) => (await snapshot.query(sql)).rows[0]!;

    const taken = await one(
      `SELECT pg_catalog.pg_export_snapshot() AS id,
              extract(epoch FROM pg_catalog.now())::text AS at,
              pg_catalog.current_setting('server_version_num')::int AS version,
              pg_catalog.current_setting('server_version') AS server`,
    );
    at = Number(taken.at);

    const tables: Record<string, TableContent> = {};
    for (const { name: table } of (await snapshot.query(TABLES_SQL)).rows) {
      const content = await one(contentSql(String(table), HOLD_KEY));
      tables[String(table)] = {
        rows: Number(content.rows),
        digest: String(content.digest),
      };
    }
    if (!tables.payload_migrations || !tables.media) {
      throw new Error("This database has not been migrated by this CMS.");
    }
    const schema = await one(SCHEMA_SQL);
    const migrations = (
      await snapshot.query(
        "SELECT name FROM public.payload_migrations WHERE batch <> -1 ORDER BY name",
      )
    ).rows.map((row) => String(row.name));
    mediaSql = await mediaQuery(snapshot);
    rows = (await snapshot.query(mediaSql)).rows;
    files = expectedFiles(rows, store.kind);
    first = await stamps(store, files);

    const { version } = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    facts = {
      format: FORMAT,
      label,
      takenAt: new Date(at * 1000).toISOString(),
      snapshot: String(taken.id),
      cms: { version, revision: env.APP_REVISION ?? "unknown" },
      postgres: {
        major: Math.floor(Number(taken.version) / 10_000),
        server: String(taken.server),
        pgDump: await toolVersion("pg_dump"),
      },
      migrations,
      tables,
      schemaDigest: String(schema.md5),
      settings: {
        instanceId: env.CMS_INSTANCE_ID,
        extensions: env.CMS_EXTENSIONS,
        storage: store.kind,
        bucket: env.MEDIA_STORAGE_BUCKET ?? null,
        mediaPrefix: env.instancePrefix,
      },
      secrets: ["PAYLOAD_SECRET"],
      secretFingerprint: "",
    };

    await dumpDatabase(db, facts.snapshot, path.join(folder, DUMP_FILE));
    await snapshot.query("COMMIT");
  } finally {
    snapshot.release(true);
  }

  const media: MediaFile[] = [];
  await mkdir(path.join(folder, MEDIA_FOLDER), { recursive: true });
  for (const [key, size] of files) {
    media.push(
      await copyFileToSet(store, key, size, first.get(key)!.type, folder),
    );
  }

  // Are the records copied from still as they were?
  await waitForOpenTransactions(pool, at);
  const now = new Map(
    (await pool.query(mediaSql)).rows.map((row) => [
      row.id,
      JSON.stringify(row),
    ]),
  );
  const changed = rows.find((row) => now.get(row.id) !== JSON.stringify(row));
  if (changed) {
    throw new Changed(`Media ${String(changed.id)} changed during the backup.`);
  }
  // A file can be rewritten without its record changing: a failed save.
  for (const [key, { stamp }] of await stamps(store, files)) {
    if (first.get(key)!.stamp !== stamp) {
      throw new Changed(`A file changed during the backup: ${key}`);
    }
  }

  const id = name(new Date(facts.takenAt));
  const dump = path.join(folder, DUMP_FILE);
  const manifest: Manifest = {
    ...facts,
    name: id,
    secretFingerprint: secretFingerprint(env.PAYLOAD_SECRET, id),
    database: {
      size: (await stat(dump)).size,
      sha256: await sha256File(dump),
    },
    media,
  };
  await writeFile(
    path.join(folder, MANIFEST_FILE),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await signManifest(folder, env.PAYLOAD_SECRET);
  await writeSums(folder, manifest);
  return manifest;
}

/**
 * What killed backups left behind. Only one backup runs at a time. A plain
 * folder whose encrypted set exists and verifies is left over too.
 */
async function removeUnfinished(directory: string): Promise<void> {
  const ours = (name: string) =>
    NAME_PATTERN.exec(name)?.[1] === env.CMS_INSTANCE_ID;
  const entries = await readdir(directory);
  for (const entry of entries) {
    if (!entry.endsWith(PARTIAL)) continue;
    let base = entry.slice(0, -PARTIAL.length);
    if (base.endsWith(RECORD)) base = base.slice(0, -RECORD.length);
    if (base.endsWith(SEALED)) base = base.slice(0, -SEALED.length);
    if (!ours(base)) continue;
    log(`Removing an unfinished backup: ${entry}`);
    await rm(path.join(directory, entry), { recursive: true, force: true });
  }
  if (!env.BACKUP_AGE_RECIPIENT) return;
  const sets = await listSets(directory, env.CMS_INSTANCE_ID);
  for (const set of sets) {
    const sealedToo = sets.some(
      (other) => other.sealed && other.verified && other.name === set.name,
    );
    if (!set.sealed && sealedToo) {
      await rm(path.join(directory, set.name), {
        recursive: true,
        force: true,
      });
    }
  }
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await writeFile(`${file}${PARTIAL}`, `${JSON.stringify(value)}\n`);
  await rename(`${file}${PARTIAL}`, file);
}

const record = (directory: string, ok: boolean) =>
  writeJson(path.join(directory, LAST_RUN), {
    at: new Date().toISOString(),
    ok,
  });

async function backup(label: Label, directory: string): Promise<void> {
  const store = configuredStore(env);
  const payload = await getPayload({ config, disableOnInit: true });
  const { pool } = payload.db as unknown as { pool: Pool };

  const lock = await pool.connect();
  lock.on("error", () => fail("Lost the database connection. Stopping."));
  const locked = await lock.query("SELECT pg_try_advisory_lock($1) AS ok", [
    BACKUP_LOCK_KEY,
  ]);
  if (locked.rows[0]?.ok !== true) fail("Another backup is running.");

  await mkdir(directory, { recursive: true, mode: 0o700 });
  // Until this run ends well, it counts as failed, also if it is killed.
  await record(directory, false);
  await removeUnfinished(directory);

  const suffix = setName(env.CMS_INSTANCE_ID, new Date());
  const working = path.join(directory, `${suffix}${PARTIAL}`);
  let manifest: Manifest | undefined;
  for (let attempt = 1; !manifest; attempt += 1) {
    await mkdir(working, { mode: 0o700 });
    try {
      manifest = await writeSet(
        pool,
        store,
        working,
        (takenAt) => setName(env.CMS_INSTANCE_ID, takenAt),
        label,
      );
      // Its own checksums and authentication, before it gets its final name.
      await verifySet(working, {
        partial: true,
        secret: env.PAYLOAD_SECRET,
      });
    } catch (error) {
      manifest = undefined;
      await rm(working, { recursive: true, force: true });
      if (!(error instanceof Changed) || attempt >= ATTEMPTS) throw error;
      log(`${error.message} Trying once more with a new snapshot.`);
      await sleep(RETRY_PAUSE_MS);
    }
  }
  const folder = path.join(directory, manifest.name);
  await rename(working, folder);
  const bytes = manifest.media.reduce(
    (total, file) => total + file.size,
    manifest.database.size,
  );
  log(
    `Verified set ${manifest.name}: ${Object.keys(manifest.tables).length} tables, ${manifest.media.length} media files, ${bytes} bytes.`,
  );

  if (!env.BACKUP_AGE_RECIPIENT) {
    log("Not encrypted: set BACKUP_AGE_RECIPIENT before it leaves the host.");
  } else {
    const sealed = await seal(
      folder,
      directory,
      env.BACKUP_AGE_RECIPIENT,
      manifest,
    );
    await rm(folder, { recursive: true, force: true });
    log(`Encrypted as ${path.basename(sealed)}.`);
    if (env.BACKUP_COPY_DIR) {
      await copySealed(sealed, path.resolve(env.BACKUP_COPY_DIR));
      log(`Copied to ${env.BACKUP_COPY_DIR} and read back.`);
    }
  }
  await record(directory, true);
}

/** Only encrypted sets count: nothing else may be off the host. */
async function status(directory: string): Promise<void> {
  const newest = (await listSets(directory, env.CMS_INSTANCE_ID))
    .filter((set) => set.sealed && set.verified)
    .sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt))[0];
  if (!newest) fail(`No verified off-host set in ${directory}.`);
  const hours = (Date.now() - Date.parse(newest.takenAt)) / 3_600_000;
  const age = `The newest verified off-host set, ${newest.name}, is ${hours.toFixed(1)} hours old.`;
  if (hours > STALE_HOURS) {
    fail(`${age} The limit is ${STALE_HOURS} hours.`);
  }
  log(age);
}

async function prune(directory: string): Promise<void> {
  const last = await readJson<{ ok: boolean }>(path.join(directory, LAST_RUN));
  if (!last?.ok) {
    fail("The last backup did not succeed, so nothing is deleted.");
  }
  const confirmed =
    (await readJson<string[]>(path.join(directory, UPGRADES))) ?? [];
  const copies = env.BACKUP_COPY_DIR ? [path.resolve(env.BACKUP_COPY_DIR)] : [];
  for (const folder of [directory, ...copies]) {
    const sets = await listSets(folder, env.CMS_INSTANCE_ID);
    for (const set of sets.filter((entry) => !entry.verified)) {
      log(`Kept, but it does not verify: ${set.name} (${set.problem})`);
    }
    const unwanted = new Set(setsToDelete(sets, confirmed, new Date()));
    for (const set of sets) {
      if (!set.verified || !unwanted.has(set.name)) continue;
      for (const file of set.paths) {
        await rm(file, { recursive: true, force: true });
      }
      log(`Deleted ${set.name} from ${folder}.`);
    }
    log(`${folder}: ${sets.length - unwanted.size} set(s) kept.`);
  }
}

/** The newest upgrade backup belongs to the upgrade that just succeeded. */
async function upgraded(directory: string): Promise<void> {
  const newest = (await listSets(directory, env.CMS_INSTANCE_ID))
    .filter((set) => set.verified && set.label === "upgrade")
    .sort((a, b) => Date.parse(b.takenAt) - Date.parse(a.takenAt))[0];
  if (!newest) {
    fail("No upgrade backup found. Make one before every upgrade.");
  }
  const file = path.join(directory, UPGRADES);
  const confirmed = (await readJson<string[]>(file)) ?? [];
  await writeJson(file, [...new Set([...confirmed, newest.name])]);
  log(`Recorded: the upgrade after ${newest.name} succeeded.`);
}

const [command, argument, ...extra] = process.argv.slice(2);
const takesArgument = command === "status";
if (extra.length || (argument !== undefined && !takesArgument)) fail(USAGE);
const directory = path.resolve(env.BACKUP_DIR);

try {
  if (command === undefined) await backup("scheduled", directory);
  else if (command === "upgrade") await backup("upgrade", directory);
  else if (command === "upgraded") await upgraded(directory);
  else if (command === "prune") await prune(directory);
  else if (command === "status") {
    const where = argument ?? env.BACKUP_COPY_DIR;
    if (!where) fail("Set BACKUP_COPY_DIR, or name the off-host folder.");
    await status(path.resolve(where));
  } else fail(USAGE);
} catch (error) {
  fail(
    `Backup failed. ${error instanceof Error ? error.message : "Unknown error."}`,
  );
}
