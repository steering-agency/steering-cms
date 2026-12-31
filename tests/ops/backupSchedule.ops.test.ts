/**
 * Encrypted sets, the copy off the host, the age check and pruning. The private
 * key is only given to the restore.
 */
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localStore } from "../../src/ops/lib/mediaStore";
import {
  ageKeys,
  backup,
  expectConsistent,
  newProject,
  owner,
  ownedDatabase,
  removeFolders,
  restore,
  rows,
  tableCount,
  temporaryFolder,
  whileServing,
} from "./backupSupport";
import { cleanUp, createDatabase, script } from "./helpers";
import { apiAs, image, upload } from "./seed";

let project: string;
let source: string;
/** The private key, kept apart from everything the backup can reach. */
let identity: string;
let env: Record<string, string>;
let directory: string;
let offsite: string;

beforeAll(async () => {
  project = newProject();
  source = await ownedDatabase(project);
  await whileServing(project, source, {}, async (base) => {
    const api = await apiAs(base, owner());
    const { doc: site } = await api<{ doc: { id: number } }>(
      "POST",
      "/api/sites",
      { name: "alpha", slug: "alpha", defaultLocale: "en" },
    );
    await api(
      "POST",
      "/api/media?locale=en",
      upload(await image("jpeg"), "photo.jpg", "image/jpeg", {
        site: site.id,
        alt: "photo",
      }),
    );
  });
  const keys = ageKeys();
  identity = keys.identity;
  const { recipient } = keys;
  directory = temporaryFolder();
  offsite = temporaryFolder();
  env = { BACKUP_AGE_RECIPIENT: recipient, BACKUP_COPY_DIR: offsite };
});

afterAll(async () => {
  await cleanUp();
  removeFolders();
});

const run = async (words: string[], extra: Record<string, string> = {}) =>
  backup(project, source, directory, { ...env, ...extra }, words).done;

const files = (folder: string) =>
  readdirSync(folder).filter((name) => name.startsWith("cms-"));
const sealed = (folder: string) =>
  files(folder)
    .filter((name) => name.endsWith(".tar.age"))
    .sort();

function emptyTarget() {
  const installation = newProject();
  return {
    project: installation,
    url: createDatabase().url,
    media: path.join(installation, "media"),
  };
}

/** No table and no file was written. */
function expectUntouched(target: ReturnType<typeof emptyTarget>) {
  expect(tableCount(target.url)).toBe(0);
  expect(existsSync(target.media) ? readdirSync(target.media) : []).toEqual([]);
}

const restoreWith = (
  target: ReturnType<typeof emptyTarget>,
  file: string,
  key: string,
) =>
  script(target.project, target.url, "ops/restore", [file, `identity=${key}`])
    .done;

describe("encrypted backups", () => {
  it("leave only encrypted sets, here and off the host", async () => {
    const result = await run([]);
    expect(result.code, result.output).toBe(0);
    for (const folder of [directory, offsite]) {
      const [name] = sealed(folder);
      expect(files(folder).sort()).toEqual([name, `${name}.json`]);
      expect(
        readFileSync(path.join(folder, name!)).subarray(0, 21).toString(),
      ).toBe("age-encryption.org/v1");
    }
  });

  it("keep nothing about the content in the record beside a set", () => {
    const [name] = sealed(offsite);
    for (const folder of [directory, offsite]) {
      const text = readFileSync(path.join(folder, `${name}.json`), "utf8");
      // Exactly these: no file, table or bucket name and no fingerprint.
      expect(Object.keys(JSON.parse(text) as object).sort()).toEqual([
        "label",
        "name",
        "sha256",
        "size",
        "takenAt",
      ]);
      expect(text).not.toMatch(/photo|payload|media|secret|migration/i);
    }
  });

  it("restore with the private key", async () => {
    const target = emptyTarget();
    const [name] = sealed(offsite);
    const result = await restoreWith(
      target,
      path.join(offsite, name!),
      identity,
    );
    expect(result.code, result.output).toBe(0);
    expect(rows(target.url)).toBe(rows(source));
    await expectConsistent(target.url, localStore(target.media));
  });

  it("do not restore without it, or when damaged", async () => {
    const [name] = sealed(offsite);
    const file = path.join(offsite, name!);
    const other = path.join(temporaryFolder(), "other.key");
    execFileSync("age-keygen", ["-o", other], { stdio: "pipe" });

    const copy = temporaryFolder();
    cpSync(offsite, copy, { recursive: true });
    appendFileSync(path.join(copy, name!), "x");
    // Without its record beside it, age itself has to notice.
    const alone = temporaryFolder();
    cpSync(path.join(copy, name!), path.join(alone, name!));

    for (const [set, key, message] of [
      [file, other, "age failed"],
      [path.join(copy, name!), identity, "differs from its record"],
      [path.join(alone, name!), identity, "age failed"],
    ] as const) {
      const target = emptyTarget();
      const result = await restoreWith(target, set, key);
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain(message);
      expect(tableCount(target.url)).toBe(0);
    }
    const target = emptyTarget();
    const result = await restore(target.project, target.url, file).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("identity=");
  });

  it.each([
    [
      "a symbolic link",
      (inside: string) =>
        symlinkSync("/etc/hostname", path.join(inside, "link")),
    ],
    [
      "a hard link",
      (inside: string) => {
        writeFileSync(path.join(inside, "file"), "x");
        linkSync(path.join(inside, "file"), path.join(inside, "link"));
      },
    ],
  ])("refuse an archive holding %s", async (_what, fill) => {
    const inside = temporaryFolder();
    fill(inside);
    const out = temporaryFolder();
    const tar = path.join(out, "x.tar");
    execFileSync("tar", ["-C", inside, "-cf", tar, "."]);
    const file = path.join(out, "cms-local-20260101T000000Z-000000.tar.age");
    execFileSync("age", ["-r", env.BACKUP_AGE_RECIPIENT!, "-o", file, tar]);
    const target = emptyTarget();
    const result = await restoreWith(target, file, identity);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("something a backup never does");
    expectUntouched(target);
  });

  it("do not restore under another name, or with a changed record", async () => {
    const [name] = sealed(offsite);
    const record = JSON.parse(
      readFileSync(path.join(offsite, `${name}.json`), "utf8"),
    ) as Record<string, unknown>;
    const copyAs = (
      file: string,
      contents: Record<string, unknown> | undefined,
    ) => {
      const folder = temporaryFolder();
      cpSync(path.join(offsite, name!), path.join(folder, file));
      if (contents) {
        writeFileSync(
          path.join(folder, `${file}.json`),
          JSON.stringify(contents),
        );
      }
      return path.join(folder, file);
    };
    const other = name!.replace(/[0-9a-f]{6}(?=\.tar\.age$)/, "000000");

    for (const [set, message] of [
      [copyAs(other, undefined), "restored under its own name"],
      [
        copyAs(other, { ...record, name: other.replace(".tar.age", "") }),
        "restored under its own name",
      ],
      [
        copyAs(name!, { ...record, takenAt: new Date().toISOString() }),
        "record beside the set does not match",
      ],
      [
        copyAs(name!, { ...record, label: "upgrade" }),
        "record beside the set does not match",
      ],
    ] as const) {
      const target = emptyTarget();
      const result = await restoreWith(target, set, identity);
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain(message);
      expectUntouched(target);
    }
  });
});

describe("the off-host age check", () => {
  it("passes for a fresh set and fails for none or an old or damaged one", async () => {
    const fresh = await run(["status"]);
    expect(fresh.code, fresh.output).toBe(0);
    expect(fresh.output).toContain("hours old");

    const none = await run(["status", temporaryFolder()]);
    expect(none.code, none.output).toBe(1);
    expect(none.output).toContain("No verified off-host set");

    // The same set, as if it had been made a day ago.
    const old = temporaryFolder();
    cpSync(offsite, old, { recursive: true });
    const [name] = sealed(old);
    const record = path.join(old, `${name}.json`);
    const contents = JSON.parse(readFileSync(record, "utf8")) as {
      takenAt: string;
    };
    contents.takenAt = new Date(Date.now() - 26 * 3_600_000).toISOString();
    writeFileSync(record, JSON.stringify(contents));
    const stale = await run(["status", old]);
    expect(stale.code, stale.output).toBe(1);
    expect(stale.output).toContain("The limit is 13 hours");

    appendFileSync(path.join(old, name!), "x");
    const damaged = await run(["status", old]);
    expect(damaged.code, damaged.output).toBe(1);
    expect(damaged.output).toContain("No verified off-host set");
  });

  it("does not count a set that is not encrypted", async () => {
    const plain = temporaryFolder();
    const result = await backup(project, source, plain).done;
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain("Not encrypted");
    const status = await run(["status", plain]);
    expect(status.code, status.output).toBe(1);
  });
});

describe("a backup that fails on the way off the host", () => {
  it("keeps the local set, reports failure and blocks pruning", async () => {
    const blocked = path.join(temporaryFolder(), "not-a-folder");
    writeFileSync(blocked, "");
    const before = sealed(directory).length;
    const result = await run([], { BACKUP_COPY_DIR: blocked });
    expect(result.code, result.output).toBe(1);
    expect(sealed(directory)).toHaveLength(before + 1);

    const pruning = await run(["prune"]);
    expect(pruning.code, pruning.output).toBe(1);
    expect(pruning.output).toContain("nothing is deleted");
    expect(sealed(directory)).toHaveLength(before + 1);
  });

  it("leaves no set when encryption fails", async () => {
    const empty = temporaryFolder();
    const result = await backup(project, source, empty, {
      ...env,
      PATH: `${brokenAge()}:${process.env.PATH}`,
    }).done;
    expect(result.code, result.output).toBe(1);
    expect(sealed(empty)).toEqual([]);
    expect(sealed(offsite)).not.toContain(files(empty)[0]);
  });
});

/** An `age` that writes part of its output and fails. */
function brokenAge(): string {
  const bin = temporaryFolder();
  writeFileSync(
    path.join(bin, "age"),
    '#!/bin/sh\nfor a in "$@"; do last="$a"; done\nhead -c 100 > "$4"\nexit 1\n',
    { mode: 0o755 },
  );
  return bin;
}

describe("pruning", () => {
  // One clock reading, so a set has the same name in every folder.
  const now = Date.now();

  /** A copy of the newest set, renamed and dated `days` ago. */
  function aged(folder: string, days: number, label = "scheduled"): string {
    const [name] = sealed(offsite).slice(-1);
    const takenAt = new Date(now - days * 86_400_000);
    const stamp = takenAt
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
    const id = `cms-local-${stamp}-${String(days).padStart(6, "0")}`;
    cpSync(path.join(offsite, name!), path.join(folder, `${id}.tar.age`));
    const record = JSON.parse(
      readFileSync(path.join(offsite, `${name}.json`), "utf8"),
    ) as Record<string, unknown>;
    writeFileSync(
      path.join(folder, `${id}.tar.age.json`),
      JSON.stringify({
        ...record,
        name: id,
        takenAt: takenAt.toISOString(),
        label,
      }),
    );
    return `${id}.tar.age`;
  }

  /** The time in a set's name, as an instant. */
  const taken = (name: string) =>
    name.replace(
      /^.*-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-.*$/,
      "$1-$2-$3T$4:$5:$6Z",
    );

  it("deletes what retention no longer keeps, here and off the host", async () => {
    const good = await run([]);
    expect(good.code, good.output).toBe(0);
    const old: string[] = [];
    let upgrade = "";
    let damaged = "";
    for (const folder of [directory, offsite]) {
      for (let days = 3; days <= 20; days += 1) {
        const name = aged(folder, days);
        if (folder === directory) old.push(name);
      }
      upgrade = aged(folder, 40, "upgrade");
      damaged = aged(folder, 50);
      appendFileSync(path.join(folder, damaged), "x");
    }

    const before: Record<string, string[]> = {
      [directory]: sealed(directory),
      [offsite]: sealed(offsite),
    };

    const result = await run(["prune"]);
    expect(result.code, result.output).toBe(0);
    for (const folder of [directory, offsite]) {
      const left = sealed(folder);
      // 14 days have a set: those of the recent sets, then the newest old ones.
      const recentDays = new Set(
        before[folder]!.filter(
          (name) => Date.parse(taken(name)) > now - 2 * 86_400_000,
        ).map((name) => taken(name).slice(0, 10)),
      );
      expect(left.filter((name) => old.includes(name))).toHaveLength(
        14 - recentDays.size,
      );
      expect(left).not.toContain(old.at(-1));
      expect(existsSync(path.join(folder, `${old.at(-1)}.json`))).toBe(false);
      expect(left).toContain(upgrade);
      expect(left).toContain(damaged);
    }
    expect(result.output).toContain("does not verify");
  });

  it("releases an upgrade's set once a later upgrade is confirmed", async () => {
    const [older] = sealed(directory).filter((name) =>
      name.includes("-000040"),
    );
    const made = await run(["upgrade"]);
    expect(made.code, made.output).toBe(0);
    const recorded = await run(["upgraded"]);
    expect(recorded.code, recorded.output).toBe(0);
    const result = await run(["prune"]);
    expect(result.code, result.output).toBe(0);
    expect(sealed(directory)).not.toContain(older);
    expect(sealed(offsite)).not.toContain(older);
  });

  it("refuses without a record of a successful backup", async () => {
    const elsewhere = temporaryFolder();
    mkdirSync(path.join(elsewhere, "sub"));
    const result = await backup(project, source, elsewhere, env, ["prune"])
      .done;
    expect(result.code, result.output).toBe(1);
    unlinkSync(path.join(directory, ".last-run.json"));
    const missing = await run(["prune"]);
    expect(missing.code, missing.output).toBe(1);
  });
});
