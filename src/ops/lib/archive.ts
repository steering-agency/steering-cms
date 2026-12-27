/**
 * The form of a set that may leave the host: one `tar` archive of the set
 * folder, encrypted with `age` to a public key, with a small record beside it.
 *
 *   <name>.tar.age        the encrypted set
 *   <name>.tar.age.json   its name, time, label, size and checksum
 *
 * The host holds only the public key, so it cannot read its own old sets.
 * `age` shows that a set is undamaged, not who made it: a restore checks that
 * with `manifest.hmac`, inside the set. The record is not encrypted: it says
 * nothing about what is inside the set. It is not authenticated either, so
 * protect the folder the sets are kept in.
 */
import { spawn, type ChildProcess } from "node:child_process";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import {
  listFiles,
  NAME_PATTERN,
  PARTIAL,
  sha256File,
  verifySet,
  type Label,
  type Manifest,
} from "./manifest";
import type { ListedSet } from "./retention";

export const SEALED = ".tar.age";
export const RECORD = ".json";

export type SetRecord = {
  name: string;
  takenAt: string;
  label: Label;
  size: number;
  sha256: string;
};

/** Waits for a command and returns what it printed, or throws. */
function finished(tool: string, child: ChildProcess): Promise<string> {
  let output = "";
  let errors = "";
  child.stdout?.on("data", (chunk) => (output += String(chunk)));
  child.stderr?.on("data", (chunk) => (errors += String(chunk)));
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) return resolve(output);
      reject(
        new Error(
          `${tool} failed (${signal ?? `exit ${code}`}): ${errors.trim().slice(0, 500)}`,
        ),
      );
    });
  });
}

/** Encrypts a set folder to `<folder's name>.tar.age` in `directory`. */
export async function seal(
  folder: string,
  directory: string,
  recipient: string,
  record: Pick<SetRecord, "name" | "takenAt" | "label">,
): Promise<string> {
  const file = path.join(directory, `${record.name}${SEALED}`);
  const working = `${file}${PARTIAL}`;
  try {
    const tar = spawn("tar", ["-C", folder, "-cf", "-", "."], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const age = spawn("age", ["-r", recipient, "-o", working], {
      stdio: ["pipe", "ignore", "pipe"],
    });
    // Its own exit code reports the failure.
    age.stdin.on("error", () => {});
    tar.stdout.pipe(age.stdin);
    const packed = new Promise<void>((resolve, reject) => {
      let errors = "";
      tar.stderr.on("data", (chunk) => (errors += String(chunk)));
      tar.on("error", reject);
      tar.on("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`tar failed: ${errors}`)),
      );
    });
    await Promise.all([packed, finished("age", age)]);
    await rename(working, file);
  } finally {
    await rm(working, { force: true });
  }
  await writeRecord(file, {
    ...record,
    size: (await stat(file)).size,
    sha256: await sha256File(file),
  });
  return file;
}

/**
 * The record lies in plain text beside the set and leaves the host with it. Its
 * fields are picked one by one: what is passed in may hold much more.
 */
async function writeRecord(
  file: string,
  { name, takenAt, label, size, sha256 }: SetRecord,
): Promise<void> {
  const record: SetRecord = { name, takenAt, label, size, sha256 };
  const target = `${file}${RECORD}`;
  await writeFile(`${target}${PARTIAL}`, `${JSON.stringify(record)}\n`);
  await rename(`${target}${PARTIAL}`, target);
}

/** The record of a sealed set, once the file is proven to match it. */
export async function checkSealed(file: string): Promise<SetRecord> {
  let record: SetRecord;
  try {
    record = JSON.parse(
      await readFile(`${file}${RECORD}`, "utf8"),
    ) as SetRecord;
  } catch {
    throw new Error(`No readable record beside ${path.basename(file)}.`);
  }
  const matches =
    `${record.name}${SEALED}` === path.basename(file) &&
    (await stat(file)).size === record.size &&
    (await sha256File(file)) === record.sha256;
  if (!matches) {
    throw new Error(`${path.basename(file)} differs from its record.`);
  }
  return record;
}

/** Copies a sealed set elsewhere and reads the copy back. */
export async function copySealed(
  file: string,
  directory: string,
): Promise<void> {
  const record = await checkSealed(file);
  await mkdir(directory, { recursive: true });
  const target = path.join(directory, path.basename(file));
  try {
    await copyFile(file, `${target}${PARTIAL}`);
    await rename(`${target}${PARTIAL}`, target);
  } finally {
    await rm(`${target}${PARTIAL}`, { force: true });
  }
  if ((await sha256File(target)) !== record.sha256) {
    throw new Error("The copy differs from the original.");
  }
  await writeRecord(target, record);
}

const REFUSED = "The archive holds something a backup never does.";

/**
 * A set is restored only under the name it was made with, and the record beside
 * an encrypted one must be its own.
 */
export function checkIdentity(
  manifest: Pick<Manifest, "name" | "takenAt" | "label">,
  folder: string,
  record?: SetRecord,
): void {
  const name = path.basename(folder);
  if (manifest.name !== name) {
    throw new Error(
      `The set is named ${manifest.name} inside and ${name} outside. A set is restored under its own name.`,
    );
  }
  if (
    record &&
    (record.name !== manifest.name ||
      record.takenAt !== manifest.takenAt ||
      record.label !== manifest.label)
  ) {
    throw new Error(
      "The record beside the set does not match what is inside it.",
    );
  }
}

/**
 * Decrypts a sealed set into `into`, which must be empty. Only plain files and
 * folders below it are accepted from the archive.
 */
export async function unseal(
  file: string,
  identity: string,
  into: string,
): Promise<string> {
  const tarFile = path.join(into, "set.tar");
  await finished(
    "age",
    spawn("age", ["-d", "-i", identity, "-o", tarFile, file], {
      stdio: ["ignore", "ignore", "pipe"],
    }),
  );
  const list = (flags: string) =>
    finished(
      "tar",
      spawn("tar", [flags, tarFile], { stdio: ["ignore", "pipe", "pipe"] }),
    ).then((text) => text.split("\n").filter(Boolean));
  // Links show in the type character, or as ` -> `, which no stored name can
  // hold. The words "link to" can be part of a file name.
  const plain = (await list("-tvf")).every(
    (line) => /^[-d]/.test(line) && !line.includes(" -> "),
  );
  const inside = (await list("-tf")).every(
    (name) => !name.startsWith("/") && !name.split("/").includes(".."),
  );
  if (!plain || !inside) throw new Error(REFUSED);
  const folder = path.join(into, path.basename(file, SEALED));
  await mkdir(folder, { mode: 0o700 });
  await finished(
    "tar",
    spawn("tar", ["-C", folder, "-xf", tarFile], {
      stdio: ["ignore", "ignore", "pipe"],
    }),
  );
  await rm(tarFile);
  // Not every `tar` lists a hard link as one, so look at what it wrote.
  for (const name of await listFiles(folder)) {
    if ((await lstat(path.join(folder, name))).nlink > 1) {
      throw new Error(REFUSED);
    }
  }
  return folder;
}

export type StoredSet = ListedSet & {
  /** Its files or folders, for deleting. */
  paths: string[];
  sealed: boolean;
  problem?: string;
};

/** The sets of one instance in a folder, each checked in full. */
export async function listSets(
  directory: string,
  instanceId: string,
): Promise<StoredSet[]> {
  let entries: string[];
  try {
    entries = await readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const sets: StoredSet[] = [];
  for (const entry of entries.sort()) {
    const sealed = entry.endsWith(SEALED);
    const name = sealed ? entry.slice(0, -SEALED.length) : entry;
    const match = NAME_PATTERN.exec(name);
    if (match?.[1] !== instanceId) continue;
    const full = path.join(directory, entry);
    const unknown = {
      name,
      takenAt: match[2]!.replace(
        /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,
        "$1-$2-$3T$4:$5:$6Z",
      ),
      label: "scheduled" as Label,
      verified: false,
      sealed,
      paths: sealed ? [full, `${full}${RECORD}`] : [full],
    };
    try {
      const { takenAt, label } = sealed
        ? await checkSealed(full)
        : await verifySet(full);
      sets.push({ ...unknown, takenAt, label, verified: true });
    } catch (error) {
      sets.push({ ...unknown, problem: (error as Error).message });
    }
  }
  return sets;
}
