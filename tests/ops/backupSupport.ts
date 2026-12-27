/** Shared setup of the backup and restore tests. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect } from "vitest";
import { HOLD_KEY } from "../../src/lib/outboundHold";
import { mediaKey, type MediaStore } from "../../src/ops/lib/mediaStore";
import {
  addHarness,
  createDatabase,
  createProject,
  dump,
  migrate,
  psql,
  script,
  serve,
} from "./helpers";
import { request, type Account } from "./seed";

export const RUNNER = {
  NODE_ENV: "test",
  RATE_LIMIT_AUTH_PER_MINUTE: "0",
  CMS_EXTENSIONS: "projects",
};

/** The `PAYLOAD_SECRET` the scripts of `helpers.ts` run with. */
export const TEST_SECRET = "operations-test-secret-not-used-anywhere";

export const owner = (): Account => ({
  email: "owner@example.com",
  password: "synthetic-owner-password-1",
  role: "super-admin",
});

const folders: string[] = [];

export function temporaryFolder(): string {
  const folder = mkdtempSync(path.join(tmpdir(), "cms-backup-"));
  folders.push(folder);
  return folder;
}

export function removeFolders(): void {
  for (const folder of folders.splice(0)) {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** A project with its own media folder. */
export const newProject = () => addHarness(createProject());

/** A migrated database with its owner account. */
export async function ownedDatabase(project: string): Promise<string> {
  const { url } = createDatabase();
  const migrated = await migrate(project, url).done;
  expect(migrated.code, migrated.output).toBe(0);
  const account = owner();
  const created = await script(
    project,
    url,
    "ops/bootstrap-admin",
    ["bootstrap", account.email],
    `${account.password}\n`,
    RUNNER,
  ).done;
  expect(created.code, created.output).toBe(0);
  return url;
}

/** Runs a server, hands its address to `work`, then stops it. */
export async function whileServing<T>(
  project: string,
  url: string,
  env: Record<string, string>,
  work: (base: string) => Promise<T>,
): Promise<T> {
  const server = await serve(project, url, { ...RUNNER, ...env });
  try {
    return await work(server.base);
  } finally {
    server.kill();
    await server.done;
  }
}

export function backup(
  project: string,
  url: string,
  directory: string,
  env: Record<string, string> = {},
  words: string[] = [],
) {
  return script(project, url, "ops/backup", words, "", {
    BACKUP_DIR: directory,
    ...env,
  });
}

export function restore(
  project: string,
  url: string,
  set: string,
  env: Record<string, string> = {},
) {
  return script(project, url, "ops/restore", [set], "", env);
}

/** Backs up and returns the folder of the new set. */
export async function backedUp(
  project: string,
  url: string,
  directory: string,
  env: Record<string, string> = {},
): Promise<string> {
  const before = new Set(sets(directory));
  const result = await backup(project, url, directory, env).done;
  expect(result.code, result.output).toBe(0);
  const added = sets(directory).filter((name) => !before.has(name));
  expect(added, result.output).toHaveLength(1);
  return path.join(directory, added[0]!);
}

/** Everything in a backup folder, unfinished backups included. */
export function sets(directory: string): string[] {
  try {
    return readdirSync(directory)
      .filter((name) => name.startsWith("cms-"))
      .sort();
  } catch {
    return [];
  }
}

/**
 * Every row of a database, without the restore hold. Adding the hold also moves
 * the ID sequence of its table on by one.
 */
export function rows(url: string): string {
  return dump(url, "--data-only", "--inserts")
    .split("\n")
    .filter((line) => !line.includes(`'${HOLD_KEY}'`))
    .filter((line) => !line.includes("setval('public.payload_kv_id_seq'"))
    .join("\n");
}

export const tableCount = (url: string) =>
  Number(
    psql(url, "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"),
  );

export async function sha256Of(store: MediaStore, key: string) {
  const hash = createHash("sha256");
  for await (const chunk of await store.read(key)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

/**
 * The database against the files, independently of what the backup recorded:
 * every file a media row names is there with the recorded size, and there is
 * no other file.
 */
export async function expectConsistent(
  url: string,
  store: MediaStore,
): Promise<Map<string, string>> {
  const records = JSON.parse(
    psql(url, "SELECT COALESCE(json_agg(m), '[]') FROM media m"),
  ) as Record<string, unknown>[];
  const expected = new Map<string, number>();
  for (const record of records) {
    for (const [column, value] of Object.entries(record)) {
      const size = /^sizes_(.+)_filename$/.exec(column)
        ? column.replace(/_filename$/, "_filesize")
        : column === "filename"
          ? "filesize"
          : null;
      if (!size || !value) continue;
      const key = mediaKey(
        {
          filename: String(value),
          prefix: record.prefix as string | null,
          objectKey: record._objectkey as string | null,
        },
        store.kind,
        "cms/local",
      );
      expected.set(key, Number(record[size]));
    }
  }
  expect(await store.list()).toEqual([...expected.keys()].sort());
  const digests = new Map<string, string>();
  for (const [key, size] of expected) {
    expect((await store.head(key))?.size, key).toBe(size);
    digests.set(key, await sha256Of(store, key));
  }
  return digests;
}

/** What every media address serves: type and checksum. */
export async function served(
  base: string,
  authorization: string,
): Promise<Record<string, string>> {
  const response = await request(
    base,
    authorization,
    "GET",
    "/api/media?limit=500&depth=0",
  );
  const { docs } = (await response.json()) as {
    docs: {
      url: string;
      sizes?: Record<string, { url?: string | null }>;
    }[];
  };
  const found: Record<string, string> = {};
  for (const doc of docs) {
    const urls = [
      doc.url,
      ...Object.values(doc.sizes ?? {}).map((size) => size.url),
    ];
    for (const url of urls) {
      if (!url) continue;
      const address = new URL(url, base);
      const file = await request(
        base,
        authorization,
        "GET",
        `${address.pathname}${address.search}`,
      );
      const digest = createHash("sha256")
        .update(Buffer.from(await file.arrayBuffer()))
        .digest("hex");
      found[address.pathname] =
        `${file.status} ${file.headers.get("content-type")} ${digest}`;
    }
  }
  return found;
}

/** A key pair of `age`, the private key in a folder of its own. */
export function ageKeys(): { identity: string; recipient: string } {
  const identity = path.join(temporaryFolder(), "age.key");
  execFileSync("age-keygen", ["-o", identity], { stdio: "pipe" });
  const recipient = execFileSync("age-keygen", ["-y", identity], {
    encoding: "utf8",
  }).trim();
  return { identity, recipient };
}

export const sha256File = (file: string) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

/**
 * Writes `SHA256SUMS` anew from the files that are there, as someone who
 * changes a set on purpose would.
 */
export function resum(folder: string): void {
  const names = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(folder, path.join(entry.parentPath, entry.name)),
    )
    .filter((name) => name !== "SHA256SUMS")
    .sort();
  writeFileSync(
    path.join(folder, "SHA256SUMS"),
    names
      .map((name) => `${sha256File(path.join(folder, name))}  ${name}\n`)
      .join(""),
  );
}

const which = (tool: string) =>
  execFileSync("sh", ["-c", `command -v ${tool}`], {
    encoding: "utf8",
  }).trim();

/**
 * Stand-ins for Postgres tools, to interrupt or damage a step. `$REAL` in a
 * script is the real tool. Returns the `PATH` that finds them first.
 */
export function shims(
  scripts: Partial<Record<"pg_dump" | "pg_restore", string>>,
): { PATH: string } {
  const folder = temporaryFolder();
  const bin = path.join(folder, "bin");
  mkdirSync(bin);
  for (const [tool, body] of Object.entries(scripts)) {
    const file = path.join(bin, tool);
    writeFileSync(
      file,
      `#!/bin/sh\nREAL=${which(tool)}\nSTATE=${folder}\n${body}\n`,
    );
    chmodSync(file, 0o755);
  }
  return { PATH: `${bin}:${process.env.PATH}` };
}
