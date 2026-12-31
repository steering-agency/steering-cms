/**
 * A backup either produces a complete, checked set or nothing that looks like
 * one. A restore either completes or leaves the database untouched. Failures
 * are made with stand-ins for the Postgres tools, killed processes, a full
 * disk and damaged files. `OPS_SMALL_DISK` is a mounted file system of 1 MiB.
 */
import { spawn } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  truncateSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  signManifest,
  verifySet,
  writeSums,
  type Manifest,
} from "../../src/ops/lib/manifest";
import { localStore } from "../../src/ops/lib/mediaStore";
import {
  backedUp,
  backup,
  expectConsistent,
  newProject,
  owner,
  ownedDatabase,
  removeFolders,
  restore,
  resum,
  sets,
  shims,
  tableCount,
  temporaryFolder,
  TEST_SECRET,
  whileServing,
} from "./backupSupport";
import { cleanUp, createDatabase, psql, waitUntil, type Run } from "./helpers";
import * as s3 from "./s3";
import { apiAs, image, mp4, upload } from "./seed";

/** Large enough that copying it can be interrupted. */
const LARGE = 200 * 1024 * 1024;

let sourceProject: string;
let source: string;
let good: string;
let largeFile: string;

beforeAll(async () => {
  sourceProject = newProject();
  source = await ownedDatabase(sourceProject);
  await whileServing(sourceProject, source, {}, async (base) => {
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
    await api(
      "POST",
      "/api/media?locale=en",
      upload(mp4(), "clip.mp4", "video/mp4", { site: site.id }),
    );
  });
  // Grown without zipping it through HTTP; the record follows the file.
  largeFile = path.join(sourceProject, "media/clip.mp4");
  truncateSync(largeFile, LARGE);
  utimesSync(largeFile, new Date(0), new Date(0));
  psql(
    source,
    `UPDATE media SET filesize = ${LARGE} WHERE filename = 'clip.mp4'`,
  );
  good = await backedUp(sourceProject, source, temporaryFolder());
});

afterAll(async () => {
  await cleanUp();
  removeFolders();
});

/** A new empty installation to restore into. */
function emptyTarget() {
  const project = newProject();
  return {
    project,
    url: createDatabase().url,
    media: path.join(project, "media"),
  };
}

const mediaFiles = (folder: string) =>
  existsSync(folder) ? readdirSync(folder).sort() : [];

async function expectUntouched(target: ReturnType<typeof emptyTarget>) {
  expect(tableCount(target.url)).toBe(0);
  expect(mediaFiles(target.media)).toEqual([]);
}

async function expectRestores(
  target: ReturnType<typeof emptyTarget>,
  set = good,
) {
  const result = await restore(target.project, target.url, set).done;
  expect(result.code, result.output).toBe(0);
  await expectConsistent(target.url, localStore(target.media));
  expect(
    psql(
      target.url,
      "SELECT count(*) FROM payload_kv WHERE key = 'cms:outbound-hold'",
    ),
  ).toBe("1");
}

const damaged = (change: (folder: string) => void): string => {
  const folder = path.join(temporaryFolder(), path.basename(good));
  cpSync(good, folder, { recursive: true });
  change(folder);
  return folder;
};

/** Changes the manifest of a set in place. */
function rewrite(
  folder: string,
  change: (manifest: Record<string, unknown>) => void,
) {
  const file = path.join(folder, "manifest.json");
  const manifest = JSON.parse(readFileSync(file, "utf8")) as Record<
    string,
    unknown
  >;
  change(manifest);
  writeFileSync(file, JSON.stringify(manifest));
}

/** Waits for `condition`, then kills the command and everything it started. */
async function killWhen(run: Run, condition: () => boolean, what: string) {
  let ended = false;
  void run.done.then(() => (ended = true));
  try {
    await waitUntil(
      () => {
        if (ended) {
          throw new Error(`ended before ${what}:\n${run.output()}`);
        }
        return condition();
      },
      what,
      60_000,
    );
  } finally {
    run.kill();
    await run.done;
  }
}

/** A second connection that stays open until killed. */
function connection(url: string, sql: string) {
  const child = spawn("psql", ["-X", "-d", url, "-c", sql], {
    stdio: "ignore",
  });
  return () => child.kill("SIGKILL");
}

const otherSessions = (url: string, like: string) =>
  Number(
    psql(
      url,
      `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()
        AND pid <> pg_backend_pid() AND query LIKE '${like}'`,
    ),
  );

describe("a restore is refused before anything is written", () => {
  it("with another PAYLOAD_SECRET", async () => {
    const target = emptyTarget();
    const result = await restore(target.project, target.url, good, {
      PAYLOAD_SECRET: "a-different-secret-of-sufficient-length-000000",
    }).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("PAYLOAD_SECRET differs");
    await expectUntouched(target);
  });

  it.each([
    [
      "a changed database dump",
      (folder: string) =>
        appendFileSync(path.join(folder, "database.dump"), "x"),
      "Changed since the backup: database.dump",
    ],
    [
      "a changed media file",
      (folder: string) =>
        appendFileSync(path.join(folder, "media/photo.jpg"), "x"),
      "Changed since the backup: media/photo.jpg",
    ],
    [
      "a missing media file",
      (folder: string) => unlinkSync(path.join(folder, "media/photo.jpg")),
      "Missing from the set: media/photo.jpg",
    ],
    [
      "an added file",
      (folder: string) => writeFileSync(path.join(folder, "media/x.jpg"), "x"),
      "Not part of the set: media/x.jpg",
    ],
    [
      "no checksums",
      (folder: string) => unlinkSync(path.join(folder, "SHA256SUMS")),
      "Not a backup set",
    ],
  ])("from a set with %s", async (_what, change, message) => {
    const target = emptyTarget();
    const result = await restore(target.project, target.url, damaged(change))
      .done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain(message);
    await expectUntouched(target);
  });

  it("from a set of a newer version", async () => {
    const newer = damaged(() => {});
    const manifest: Manifest = await verifySet(newer);
    manifest.migrations.push("29990101_000000_future");
    writeFileSync(path.join(newer, "manifest.json"), JSON.stringify(manifest));
    // Signed again, as that newer version would have.
    await signManifest(newer, TEST_SECRET);
    await writeSums(newer, manifest);
    const target = emptyTarget();
    const result = await restore(target.project, target.url, newer).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("made by a newer version");
    await expectUntouched(target);
  });

  it.each([
    [
      "a changed manifest and new checksums",
      (folder: string) => rewrite(folder, (m) => (m.label = "upgrade")),
      "does not match manifest.json",
    ],
    [
      "no manifest.hmac",
      (folder: string) => unlinkSync(path.join(folder, "manifest.hmac")),
      "Missing from the set: manifest.hmac",
    ],
    [
      "another manifest.hmac",
      (folder: string) =>
        writeFileSync(
          path.join(folder, "manifest.hmac"),
          `${"0".repeat(64)}\n`,
        ),
      "does not match manifest.json",
    ],
    [
      "format 1",
      (folder: string) => {
        unlinkSync(path.join(folder, "manifest.hmac"));
        rewrite(folder, (m) => (m.format = 1));
      },
      "Backup format 1 is not supported",
    ],
    [
      "a later format",
      (folder: string) => rewrite(folder, (m) => (m.format = 3)),
      "Backup format 3 is not supported",
    ],
  ])("from a set with %s", async (_what, change, message) => {
    const target = emptyTarget();
    const set = damaged((folder) => {
      change(folder);
      resum(folder);
    });
    const result = await restore(target.project, target.url, set).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain(message);
    await expectUntouched(target);
  });

  it("from a set under another name", async () => {
    const renamed = path.join(
      temporaryFolder(),
      path.basename(good).replace(/[0-9a-f]{6}$/, "000000"),
    );
    cpSync(good, renamed, { recursive: true });
    const target = emptyTarget();
    const result = await restore(target.project, target.url, renamed).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("restored under its own name");
    await expectUntouched(target);
  });

  it("when the dump does not convert to the end", async () => {
    const target = emptyTarget();
    const result = await restore(
      target.project,
      target.url,
      good,
      shims({
        pg_restore: `
"$REAL" "$@" || exit 1
for a in "$@"; do case "$a" in --file=*) f="\${a#--file=}"; head -n 200 "$f" > "$f.cut" && mv "$f.cut" "$f";; esac; done`,
      }),
    ).done;
    expect(result.code, result.output).toBe(1);
    await expectUntouched(target);
  });

  it("into a database that holds something", async () => {
    const target = emptyTarget();
    psql(target.url, "CREATE TABLE kept (id int)");
    const result = await restore(target.project, target.url, good).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("The database is not empty");
    expect(tableCount(target.url)).toBe(1);
    expect(mediaFiles(target.media)).toEqual([]);
  });

  it("while something else is connected", async () => {
    const target = emptyTarget();
    const close = connection(target.url, "SELECT pg_sleep(60)");
    try {
      await waitUntil(
        () => otherSessions(target.url, "%pg_sleep%") === 1,
        "the other connection",
      );
      const result = await restore(target.project, target.url, good).done;
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain("other connection");
      await expectUntouched(target);
    } finally {
      close();
    }
  });

  it.each([
    ["an unknown file", "other.jpg", "not in this backup"],
    ["a different file of the same name", "photo.jpg", "a different photo.jpg"],
  ])("into media storage holding %s", async (_what, name, message) => {
    const target = emptyTarget();
    mkdirSync(target.media);
    writeFileSync(path.join(target.media, name), "something else");
    const result = await restore(target.project, target.url, good).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain(message);
    expect(tableCount(target.url)).toBe(0);
    expect(mediaFiles(target.media)).toEqual([name]);
  });
});

describe("a failed or interrupted restore", () => {
  it.each([
    ["a statement fails", "SELECT 1/0;", "division by zero"],
    [
      "a row differs from the backup",
      "INSERT INTO public.payload_kv (key, data) VALUES ('extra', '1');",
      "table payload_kv differs",
    ],
    [
      "an ID sequence is behind",
      "SELECT pg_catalog.setval('public.users_id_seq', 1, false);",
      "ID sequence of users is behind",
    ],
  ])(
    "leaves the database empty when %s, and can be run again",
    async (_what, statement, message) => {
      const target = emptyTarget();
      const result = await restore(
        target.project,
        target.url,
        good,
        shims({
          pg_restore: `
"$REAL" "$@" || exit 1
for a in "$@"; do case "$a" in --file=*) echo "${statement.replace(/"/g, '\\"')}" >> "\${a#--file=}";; esac; done`,
        }),
      ).done;
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain(message);
      expect(tableCount(target.url)).toBe(0);
      // The media is already there, identical, and is kept.
      await expectRestores(target);
    },
  );

  it("can be run again after being killed while writing media", async () => {
    const target = emptyTarget();
    const run = restore(target.project, target.url, good);
    await killWhen(
      run,
      () =>
        mediaFiles(target.media).some((name) =>
          name.startsWith(".restore-partial-"),
        ),
      "a media file being written",
    );
    expect(tableCount(target.url)).toBe(0);
    await expectRestores(target);
  });

  it("can be run again after being killed while loading the database", async () => {
    const target = emptyTarget();
    const run = restore(
      target.project,
      target.url,
      good,
      shims({
        pg_restore: `
"$REAL" "$@" || exit 1
for a in "$@"; do case "$a" in --file=*) echo "SELECT pg_sleep(5);" >> "\${a#--file=}";; esac; done`,
      }),
    );
    await killWhen(
      run,
      () => otherSessions(target.url, "%pg_sleep(5)%") === 1,
      "the database being loaded",
    );
    // The server notices once its current statement ends, and rolls back.
    await waitUntil(
      () => otherSessions(target.url, "%") === 0,
      "the abandoned session to end",
    );
    expect(tableCount(target.url)).toBe(0);
    await expectRestores(target);
  });
});

describe("a failed or interrupted backup leaves no set", () => {
  /** Restores a fresh copy of the source, to change without affecting others. */
  async function copy() {
    const target = emptyTarget();
    await expectRestores(target);
    psql(target.url, "DELETE FROM payload_kv WHERE key = 'cms:outbound-hold'");
    return target;
  }

  it("when a file the database names is missing", async () => {
    const installation = await copy();
    unlinkSync(path.join(installation.media, "photo.jpg"));
    const directory = temporaryFolder();
    const result = await backup(
      installation.project,
      installation.url,
      directory,
    ).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("A file is missing: photo.jpg");
    expect(result.output).toContain("Trying once more");
    expect(sets(directory)).toEqual([]);
  });

  it("when a file is not the size the database records", async () => {
    const installation = await copy();
    appendFileSync(path.join(installation.media, "photo.jpg"), "x");
    const directory = temporaryFolder();
    const result = await backup(
      installation.project,
      installation.url,
      directory,
    ).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("differs from its record");
    expect(sets(directory)).toEqual([]);
  });

  it("when a file keeps being rewritten while it runs", async () => {
    const installation = await copy();
    const directory = temporaryFolder();
    const file = path.join(installation.media, "photo.jpg");
    const result = await backup(
      installation.project,
      installation.url,
      directory,
      shims({ pg_dump: `"$REAL" "$@" && sleep 1 && touch '${file}'` }),
    ).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("A file changed during the backup");
    expect(sets(directory)).toEqual([]);
  });

  it("when a file is removed during the copy, on both attempts", async () => {
    const installation = await copy();
    const directory = temporaryFolder();
    const file = path.join(installation.media, "photo.jpg");
    // Gone when the copy starts, and back before the second attempt looks.
    const result = await backup(
      installation.project,
      installation.url,
      directory,
      shims({
        pg_dump: `"$REAL" "$@" || exit 1
case "$*" in *--snapshot=*) mv '${file}' '${file}.away'
(sleep 1; mv '${file}.away' '${file}') >/dev/null 2>&1 &
;; esac`,
      }),
    ).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output.match(/Trying once more/g)).toHaveLength(1);
    expect(result.output).toContain(
      "Backup failed. A file was removed during the backup: photo.jpg",
    );
    expect(sets(directory)).toEqual([]);
  });

  it("at once when a file that is there cannot be read", async () => {
    const installation = await copy();
    const directory = temporaryFolder();
    const file = path.join(installation.media, "photo.jpg");
    const result = await backup(
      installation.project,
      installation.url,
      directory,
      shims({
        pg_dump: `"$REAL" "$@" || exit 1
case "$*" in *--snapshot=*) rm '${file}' && mkdir '${file}';; esac`,
      }),
    ).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("EISDIR");
    expect(result.output).not.toContain("Trying once more");
    expect(sets(directory)).toEqual([]);
  });

  it("succeeds on the second try when a record changed once", async () => {
    const installation = await copy();
    const directory = temporaryFolder();
    const result = await backup(
      installation.project,
      installation.url,
      directory,
      shims({
        pg_dump: `"$REAL" "$@" || exit 1
case "$*" in *--snapshot=*) if [ ! -e "$STATE/done" ]; then : > "$STATE/done"
psql -X -q -d '${installation.url}' -c "UPDATE media SET updated_at = now() WHERE filename = 'photo.jpg'"
fi;; esac`,
      }),
    ).done;
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain("changed during the backup");
    expect(result.output).toContain("Trying once more");
    expect(sets(directory)).toHaveLength(1);
    await verifySet(path.join(directory, sets(directory)[0]!));
  });

  it.each([
    [
      "during the database dump",
      () =>
        shims({
          pg_dump: `"$REAL" "$@" || exit 1
case "$*" in *--snapshot=*) sleep 600;; esac`,
        }),
      (partial: string) => existsSync(path.join(partial, "database.dump")),
    ],
    [
      "while copying the media",
      () => undefined,
      (partial: string) => {
        const file = path.join(partial, "media/clip.mp4");
        return existsSync(file) && statSync(file).size > 0;
      },
    ],
  ])("when killed %s", async (what, environment, reached) => {
    const directory = temporaryFolder();
    const run = backup(sourceProject, source, directory, environment() ?? {});
    await killWhen(
      run,
      () => {
        const [name] = sets(directory);
        return name !== undefined && reached(path.join(directory, name));
      },
      what,
    );
    const [unfinished] = sets(directory);
    expect(unfinished).toMatch(/\.partial$/);

    const target = emptyTarget();
    const refused = await restore(
      target.project,
      target.url,
      path.join(directory, unfinished!),
    ).done;
    expect(refused.code, refused.output).toBe(1);
    expect(refused.output).toContain("unfinished backup");
    await expectUntouched(target);

    // The next backup clears it away and succeeds.
    await waitUntil(
      () => otherSessions(source, "%pg_advisory_lock%") === 0,
      "the lock of the killed backup to be released",
    );
    await backedUp(sourceProject, source, directory);
    expect(sets(directory)).toHaveLength(1);
    expect(sets(directory)[0]).not.toContain(".partial");
  });

  it("when another backup is running", async () => {
    const close = connection(
      source,
      "SELECT pg_advisory_lock(4206202), pg_sleep(60)",
    );
    try {
      await waitUntil(
        () => otherSessions(source, "%pg_sleep%") === 1,
        "the lock to be taken",
      );
      const directory = temporaryFolder();
      const result = await backup(sourceProject, source, directory).done;
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain("Another backup is running");
      expect(sets(directory)).toEqual([]);
    } finally {
      close();
      psql(
        source,
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid()`,
      );
    }
  });

  it("when the disk is full", async () => {
    const disk = process.env.OPS_SMALL_DISK;
    if (!disk) {
      throw new Error("Set OPS_SMALL_DISK to a mounted file system of 1 MiB.");
    }
    const directory = path.join(disk, "backups");
    rmSync(directory, { recursive: true, force: true });
    const result = await backup(sourceProject, source, directory).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("Backup failed");
    expect(sets(directory)).toEqual([]);
    rmSync(directory, { recursive: true, force: true });
  });
});

describe("storage keys that may not do the job", () => {
  const env = (
    bucket: string,
    keys: { accessKeyId: string; secretAccessKey: string },
  ) => ({
    MEDIA_STORAGE_ENDPOINT: s3.endpoint(),
    MEDIA_STORAGE_BUCKET: bucket,
    MEDIA_STORAGE_ACCESS_KEY_ID: keys.accessKeyId,
    MEDIA_STORAGE_SECRET_ACCESS_KEY: keys.secretAccessKey,
    MEDIA_STORAGE_FORCE_PATH_STYLE: "true",
  });
  let installation: ReturnType<typeof emptyTarget>;
  let set: string;

  beforeAll(async () => {
    await s3.emptyBucket(s3.sourceBucket());
    await s3.emptyBucket(s3.targetBucket());
    installation = emptyTarget();
    const storage = env(s3.sourceBucket(), s3.keys("APP"));
    installation.url = await ownedDatabase(installation.project);
    await whileServing(
      installation.project,
      installation.url,
      storage,
      async (base) => {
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
      },
    );
    set = await backedUp(
      installation.project,
      installation.url,
      temporaryFolder(),
      env(s3.sourceBucket(), s3.keys("BACKUP")),
    );
  });

  it("fails a backup with a wrong or withdrawn key", async () => {
    const directory = temporaryFolder();
    const result = await backup(
      installation.project,
      installation.url,
      directory,
      env(s3.sourceBucket(), {
        ...s3.keys("BACKUP"),
        secretAccessKey: "withdrawn-or-wrong-secret",
      }),
    ).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(/Storage could not .*HTTP 403/);
    expect(sets(directory)).toEqual([]);
  });

  it("restores with the restore key, and changes nothing with another", async () => {
    const target = emptyTarget();
    const result = await restore(
      target.project,
      target.url,
      set,
      env(s3.targetBucket(), s3.keys("RESTORE")),
    ).done;
    expect(result.code, result.output).toBe(0);
    await s3.emptyBucket(s3.targetBucket());

    // The key of the source bucket has no rights on the target.
    const refused = emptyTarget();
    const denied = await restore(
      refused.project,
      refused.url,
      set,
      env(s3.targetBucket(), s3.keys("BACKUP")),
    ).done;
    expect(denied.code, denied.output).toBe(1);
    expect(tableCount(refused.url)).toBe(0);
    expect(await s3.listKeys(s3.targetBucket())).toEqual([]);
  });

  it("refuses a set from the other kind of storage", async () => {
    const target = emptyTarget();
    const result = await restore(target.project, target.url, set).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("Restore into the same kind");
    await expectUntouched(target);
  });
});
