/**
 * The Postgres command line tools, which must be of the server's major version.
 * The password goes to them in the environment, never as an argument, so it
 * does not show in the process list.
 */
import { spawn } from "node:child_process";
import { open, stat } from "node:fs/promises";

export type Database = { url: string; env: NodeJS.ProcessEnv };

export function database(uri: string): Database {
  const url = new URL(uri);
  const password = decodeURIComponent(url.password);
  url.password = "";
  return {
    url: url.toString(),
    env: password ? { ...process.env, PGPASSWORD: password } : process.env,
  };
}

const KEPT_ERROR_CHARACTERS = 2000;

/** Runs a tool to its end. Returns its standard output, or throws. */
export function run(
  tool: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let errors = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => {
      errors = (errors + String(chunk)).slice(-KEPT_ERROR_CHARACTERS);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      reject(
        error.code === "ENOENT"
          ? new Error(`${tool} is not installed here.`)
          : error,
      );
    });
    child.on("close", (code, signal) => {
      if (code === 0) resolve(output);
      else {
        reject(
          new Error(
            `${tool} failed (${signal ?? `exit ${code}`}): ${errors.trim()}`,
          ),
        );
      }
    });
  });
}

/** One statement, returning the single value it selects. */
export async function query(db: Database, sql: string): Promise<string> {
  const output = await run(
    "psql",
    ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", db.url, "-c", sql],
    db.env,
  );
  return output.trim();
}

export const toolVersion = async (tool: string) =>
  (await run(tool, ["--version"])).trim();

/** The dump of one exported snapshot, without owners or grants. */
export async function dumpDatabase(
  db: Database,
  snapshot: string,
  file: string,
): Promise<void> {
  await run(
    "pg_dump",
    [
      "--format=custom",
      "--no-owner",
      "--no-privileges",
      `--snapshot=${snapshot}`,
      `--file=${file}`,
      "-d",
      db.url,
    ],
    db.env,
  );
  // Reads the dump's table of contents, so a broken file is caught now.
  await run("pg_restore", ["--list", file]);
}

const COMPLETE = "PostgreSQL database dump complete";

/**
 * Turns a dump into SQL. The result is used only if the tool succeeded and the
 * file ends as a whole dump does: a cut file could load part of a database.
 */
export async function dumpToSql(dump: string, file: string): Promise<void> {
  await run("pg_restore", [
    "--no-owner",
    "--no-privileges",
    `--file=${file}`,
    dump,
  ]);
  const { size } = await stat(file);
  const length = Math.min(size, 500);
  const handle = await open(file, "r");
  try {
    const { buffer } = await handle.read(
      Buffer.alloc(length),
      0,
      length,
      size - length,
    );
    if (!buffer.toString("utf8").includes(COMPLETE)) {
      throw new Error("The SQL made from the dump is cut short.");
    }
  } finally {
    await handle.close();
  }
}

/** Loads a file in one transaction: all of it, or nothing. */
export async function loadSql(db: Database, file: string): Promise<void> {
  await run(
    "psql",
    ["-X", "-q", "-1", "-v", "ON_ERROR_STOP=1", "-d", db.url, "-f", file],
    db.env,
  );
}

// What a database holds, described the same way at backup and at restore.

/** Settings under which the same row always reads the same way. */
export const STABLE_OUTPUT = [
  "SET LOCAL search_path = ''",
  "SET LOCAL timezone = 'UTC'",
  "SET LOCAL datestyle = 'ISO, YMD'",
  "SET LOCAL intervalstyle = 'postgres'",
  "SET LOCAL extra_float_digits = 1",
  "SET LOCAL bytea_output = 'hex'",
];

export const TABLES_SQL = `SELECT tablename::text AS name FROM pg_catalog.pg_tables
  WHERE schemaname = 'public' ORDER BY tablename COLLATE "C"`;

export function identifier(name: string): string {
  if (!/^[a-z0-9_]+$/.test(name)) {
    throw new Error(`Unexpected table name: ${JSON.stringify(name)}`);
  }
  return `public."${name}"`;
}

export const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;

/**
 * The row count and an order-independent digest of every row. The restore hold
 * is left out: a restore adds it.
 */
export function contentSql(table: string, holdKey: string): string {
  const where =
    table === "payload_kv" ? ` WHERE t.key <> ${literal(holdKey)}` : "";
  return `SELECT count(*) AS rows,
    COALESCE(sum(pg_catalog.hashtextextended(t::text, 0)::numeric), 0)::text AS digest
    FROM ${identifier(table)} t${where}`;
}

/** One digest of the columns, indexes, constraints, triggers and types. */
export const SCHEMA_SQL = `SELECT pg_catalog.md5(pg_catalog.string_agg(item, E'\\n' ORDER BY item COLLATE "C"))
  FROM (
    SELECT pg_catalog.format('column %s.%s %s %s %s', c.relname, a.attname,
             pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull,
             pg_catalog.pg_get_expr(d.adbin, d.adrelid)) AS item
      FROM pg_catalog.pg_attribute a
      JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
      LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL
    SELECT pg_catalog.pg_get_indexdef(i.indexrelid)
      FROM pg_catalog.pg_index i
      JOIN pg_catalog.pg_class c ON c.oid = i.indrelid
     WHERE c.relnamespace = 'public'::regnamespace
    UNION ALL
    SELECT pg_catalog.format('constraint %s %s %s', c.relname, k.conname,
             pg_catalog.pg_get_constraintdef(k.oid))
      FROM pg_catalog.pg_constraint k
      JOIN pg_catalog.pg_class c ON c.oid = k.conrelid
     WHERE c.relnamespace = 'public'::regnamespace
    UNION ALL
    SELECT pg_catalog.pg_get_triggerdef(t.oid) || ' ' || t.tgenabled::text
      FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
     WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
    UNION ALL
    SELECT pg_catalog.pg_get_functiondef(p.oid)
      FROM pg_catalog.pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
    UNION ALL
    SELECT pg_catalog.format('enum %s %s %s', t.typname, e.enumsortorder, e.enumlabel)
      FROM pg_catalog.pg_enum e
      JOIN pg_catalog.pg_type t ON t.oid = e.enumtypid
     WHERE t.typnamespace = 'public'::regnamespace
  ) AS schema_items`;
