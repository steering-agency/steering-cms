/**
 * A backup set is a folder:
 *
 *   database.dump   pg_dump custom format, without owners or grants
 *   media/          every original and generated size the database names
 *   manifest.json   what is in the set and what it needs
 *   SHA256SUMS      checksums of all of the above
 *
 * It is built under a name ending in `.partial` and renamed only once it has
 * been read back and verified.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export const FORMAT = 1;
export const DUMP_FILE = "database.dump";
export const MANIFEST_FILE = "manifest.json";
export const SUMS_FILE = "SHA256SUMS";
export const MEDIA_FOLDER = "media";
export const PARTIAL = ".partial";

export type Label = "scheduled" | "upgrade";

export type TableContent = { rows: number; digest: string };

export type MediaFile = {
  key: string;
  size: number;
  sha256: string;
  /** The stored content type, on S3 only. */
  type: string | null;
};

export type Manifest = {
  format: typeof FORMAT;
  name: string;
  label: Label;
  /** The time of the database snapshot everything here comes from. */
  takenAt: string;
  snapshot: string;
  cms: { version: string; revision: string };
  postgres: { major: number; server: string; pgDump: string };
  migrations: string[];
  tables: Record<string, TableContent>;
  schemaDigest: string;
  settings: {
    instanceId: string;
    extensions: string[];
    storage: "local" | "s3";
    bucket: string | null;
    mediaPrefix: string;
  };
  /** Names only. Their values are kept apart from the backups. */
  secrets: string[];
  secretFingerprint: string;
  database: { size: number; sha256: string };
  media: MediaFile[];
};

export const NAME_PATTERN = /^cms-(.+)-(\d{8}T\d{6}Z)-([0-9a-f]{6})$/;

export function setName(instanceId: string, takenAt: Date): string {
  const stamp = takenAt
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  return `cms-${instanceId}-${stamp}-${randomBytes(3).toString("hex")}`;
}

/**
 * Proves that a restore has the PAYLOAD_SECRET the backup was made with,
 * without storing the secret or anything it can be recovered from.
 */
export function secretFingerprint(secret: string, name: string): string {
  return createHmac("sha256", secret)
    .update(`steering-cms backup secret check v1 ${name}`)
    .digest("hex");
}

/** A media key names a file below the store's root, and nothing else. */
export function assertSafeKey(key: string): string {
  const unsafe =
    key.includes("\\") ||
    key.includes("\0") ||
    key.split("/").some((part) => part === "" || part === "." || part === "..");
  if (unsafe) throw new Error(`Unsafe media key: ${JSON.stringify(key)}`);
  return key;
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

/** Every file below a folder, as sorted relative paths. Links are refused. */
export async function listFiles(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string) => {
    for (const name of await readdir(path.join(root, folder))) {
      const relative = folder ? `${folder}/${name}` : name;
      const info = await lstat(path.join(root, relative));
      if (info.isDirectory()) await walk(relative);
      else if (info.isFile()) found.push(relative);
      else throw new Error(`Not a regular file: ${relative}`);
    }
  };
  await walk("");
  return found.sort();
}

export async function writeSums(
  folder: string,
  manifest: Manifest,
): Promise<void> {
  const lines = [
    `${manifest.database.sha256}  ${DUMP_FILE}`,
    `${await sha256File(path.join(folder, MANIFEST_FILE))}  ${MANIFEST_FILE}`,
    ...manifest.media.map(
      (file) => `${file.sha256}  ${MEDIA_FOLDER}/${file.key}`,
    ),
  ];
  await writeFile(path.join(folder, SUMS_FILE), `${lines.join("\n")}\n`);
}

function readSums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const line of text.split("\n").filter(Boolean)) {
    // A file name may hold any character but a newline, U+2028 included.
    const match = /^([0-9a-f]{64}) {2}([^\n]+)$/.exec(line);
    if (!match) throw new Error(`${SUMS_FILE} is damaged.`);
    sums.set(match[2]!, match[1]!);
  }
  return sums;
}

/**
 * Reads a set back and checks every byte of it: no file may be missing, changed
 * or extra, and the manifest must name exactly the media that is there. A set
 * put together from parts of two sets fails here.
 */
export async function verifySet(
  folder: string,
  { partial = false }: { partial?: boolean } = {},
): Promise<Manifest> {
  if (!partial && path.basename(folder).endsWith(PARTIAL)) {
    throw new Error("This is an unfinished backup. It cannot be used.");
  }
  let sumsText: string;
  let manifestText: string;
  try {
    sumsText = await readFile(path.join(folder, SUMS_FILE), "utf8");
    manifestText = await readFile(path.join(folder, MANIFEST_FILE), "utf8");
  } catch {
    throw new Error(`Not a backup set: ${folder}`);
  }
  const sums = readSums(sumsText);
  const files = (await listFiles(folder)).filter((file) => file !== SUMS_FILE);
  for (const file of sums.keys()) {
    if (!files.includes(file)) throw new Error(`Missing from the set: ${file}`);
  }
  for (const file of files) {
    const expected = sums.get(file);
    if (!expected) throw new Error(`Not part of the set: ${file}`);
    if ((await sha256File(path.join(folder, file))) !== expected) {
      throw new Error(`Changed since the backup: ${file}`);
    }
  }

  const manifest = JSON.parse(manifestText) as Manifest;
  if (manifest.format !== FORMAT) {
    throw new Error(`Unknown backup format ${String(manifest.format)}.`);
  }
  const listed = new Map(
    manifest.media.map((file) => [
      `${MEDIA_FOLDER}/${assertSafeKey(file.key)}`,
      file,
    ]),
  );
  const media = files.filter((file) => file.startsWith(`${MEDIA_FOLDER}/`));
  const matches =
    sums.get(DUMP_FILE) === manifest.database.sha256 &&
    media.length === listed.size &&
    media.every((file) => listed.get(file)?.sha256 === sums.get(file));
  if (!matches) {
    throw new Error(
      "The manifest does not describe these files. The parts may come from different backups.",
    );
  }
  return manifest;
}
