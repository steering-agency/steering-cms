/**
 * A backup restored into an empty installation is the same installation: the
 * same rows, files, accounts, tokens and preview links. Run on local disk and
 * on S3 storage with the keys each step is meant to have.
 */
import {
  copyFileSync,
  cpSync,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPreviewToken } from "../../src/lib/preview/token";
import { HOLD_KEY } from "../../src/lib/outboundHold";
import { verifySet } from "../../src/ops/lib/manifest";
import {
  localStore,
  s3Store,
  type MediaStore,
} from "../../src/ops/lib/mediaStore";
import {
  ageKeys,
  backedUp,
  backup,
  expectConsistent,
  newProject,
  owner,
  ownedDatabase,
  removeFolders,
  restore,
  resum,
  rows,
  served,
  sets,
  sha256File,
  shims,
  tableCount,
  temporaryFolder,
  whileServing,
} from "./backupSupport";
import {
  addHarness,
  cleanUp,
  createDatabase,
  createProject,
  dump,
  migrate,
  psql,
  script,
  waitUntil,
} from "./helpers";
import * as s3 from "./s3";
import {
  apiAs,
  image,
  login,
  request,
  seed,
  upload,
  type Seeded,
} from "./seed";

type Storage = {
  /** The running CMS before the backup, and the backup itself. */
  sourceEnv: () => Record<string, string>;
  backupEnv: () => Record<string, string>;
  /** The restore, and the CMS running on what it restored. */
  restoreEnv: () => Record<string, string>;
  targetEnv: () => Record<string, string>;
  store: (side: "source" | "target", project: string) => MediaStore;
  reset: () => Promise<void>;
  /** A new project has an empty folder. The one target bucket is emptied. */
  emptyTarget: () => Promise<void>;
};

const s3Env = (bucket: () => string, identity: s3.Identity) => () => ({
  MEDIA_STORAGE_ENDPOINT: s3.endpoint(),
  MEDIA_STORAGE_BUCKET: bucket(),
  MEDIA_STORAGE_ACCESS_KEY_ID: s3.keys(identity).accessKeyId,
  MEDIA_STORAGE_SECRET_ACCESS_KEY: s3.keys(identity).secretAccessKey,
  MEDIA_STORAGE_FORCE_PATH_STYLE: "true",
});

const STORAGE: Record<"local" | "s3", Storage> = {
  local: {
    sourceEnv: () => ({}),
    backupEnv: () => ({}),
    restoreEnv: () => ({}),
    targetEnv: () => ({}),
    store: (_side, project) => localStore(path.join(project, "media")),
    reset: async () => {},
    emptyTarget: async () => {},
  },
  s3: {
    sourceEnv: s3Env(s3.sourceBucket, "APP"),
    backupEnv: s3Env(s3.sourceBucket, "BACKUP"),
    restoreEnv: s3Env(s3.targetBucket, "RESTORE"),
    targetEnv: s3Env(s3.targetBucket, "TARGET_APP"),
    store: (side) =>
      s3Store(
        s3.client("ROOT"),
        side === "source" ? s3.sourceBucket() : s3.targetBucket(),
      ),
    reset: async () => {
      await s3.emptyBucket(s3.sourceBucket());
      await s3.emptyBucket(s3.targetBucket());
    },
    emptyTarget: () => s3.emptyBucket(s3.targetBucket()),
  },
};

async function statuses(
  base: string,
  authorization: string,
  urls: string[],
): Promise<number[]> {
  const found: number[] = [];
  for (const url of urls) {
    const { pathname } = new URL(url, base);
    found.push((await request(base, authorization, "GET", pathname)).status);
  }
  return found;
}

afterAll(async () => {
  await cleanUp();
  removeFolders();
});

describe.each(["local", "s3"] as const)("backup and restore, %s", (kind) => {
  const storage = STORAGE[kind];
  let sourceProject: string;
  let targetProject: string;
  let source: string;
  let target: string;
  let seeded: Seeded;
  let set: string;
  let before: {
    rows: string;
    schema: string;
    files: Map<string, string>;
    served: Record<string, string>;
    removed: number[];
  };
  let output: string;

  beforeAll(async () => {
    await storage.reset();
    sourceProject = newProject();
    targetProject = newProject();
    source = await ownedDatabase(sourceProject);
    seeded = await whileServing(
      sourceProject,
      source,
      storage.sourceEnv(),
      (base) => seed(base, owner()),
    );
    const media = await whileServing(
      sourceProject,
      source,
      storage.sourceEnv(),
      async (base) => {
        const admin = `JWT ${await login(base, owner())}`;
        return {
          served: await served(base, admin),
          removed: await statuses(base, admin, seeded.removedUrls),
        };
      },
    );
    set = await backedUp(
      sourceProject,
      source,
      temporaryFolder(),
      storage.backupEnv(),
    );
    before = {
      rows: rows(source),
      schema: dump(source, "--schema-only"),
      files: await expectConsistent(
        source,
        storage.store("source", sourceProject),
      ),
      ...media,
    };

    target = createDatabase().url;
    const restored = await restore(
      targetProject,
      target,
      set,
      storage.restoreEnv(),
    ).done;
    output = restored.output;
    expect(restored.code, restored.output).toBe(0);
  });

  it("records what it holds in the manifest, without any secret", async () => {
    const manifest = await verifySet(set);
    expect(manifest.label).toBe("scheduled");
    expect(manifest.migrations).toHaveLength(3);
    expect(manifest.settings.storage).toBe(kind);
    expect(manifest.secrets).toEqual(["PAYLOAD_SECRET"]);
    expect(manifest.media).toHaveLength(before.files.size);
    expect(manifest.tables.users!.rows).toBe(seeded.accounts.length + 1);
    const text = JSON.stringify(manifest);
    for (const secret of [
      "operations-test-secret-not-used-anywhere",
      seeded.tokens[0]!.key,
      ...Object.values(storage.backupEnv()).filter((v) => v.length > 16),
    ]) {
      if (secret.startsWith("http")) continue;
      expect(text).not.toContain(secret);
    }
    // Readable by the operator alone.
    for (const file of ["", "manifest.json", "database.dump"]) {
      expect(statSync(path.join(set, file)).mode & 0o077, file).toBe(0);
    }
  });

  it("brings back every row and the same schema, with outbound delivery held", () => {
    expect(rows(target)).toBe(before.rows);
    expect(dump(target, "--schema-only")).toBe(before.schema);
    expect(
      psql(target, `SELECT count(*) FROM payload_kv WHERE key = '${HOLD_KEY}'`),
    ).toBe("1");
    expect(output).toContain("Outbound delivery is on hold");
    expect(output).toContain("Review users and API tokens");
  });

  it("brings back exactly the files the database names", async () => {
    const files = await expectConsistent(
      target,
      storage.store("target", targetProject),
    );
    expect(files).toEqual(before.files);
  });

  it("serves them, and accounts, tokens and preview links work", async () => {
    await whileServing(
      targetProject,
      target,
      storage.targetEnv(),
      async (base) => {
        const admin = `JWT ${await login(base, owner())}`;
        const media = await served(base, admin);
        expect(media).toEqual(before.served);
        expect(
          Object.values(media).every((entry) => entry.startsWith("200 ")),
        ).toBe(true);
        expect(
          new Set(Object.values(media).map((v) => v.split(" ")[1])),
        ).toEqual(
          new Set([
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/avif",
            "application/pdf",
            "video/mp4",
          ]),
        );
        // What was replaced or deleted before the backup stays gone.
        const removed = await statuses(base, admin, seeded.removedUrls);
        expect(removed).toEqual(before.removed);
        expect(removed).not.toContain(200);

        for (const account of seeded.accounts) {
          await login(base, account);
        }
        const disabled = await request(
          base,
          admin,
          "GET",
          `/api/users?where[email][equals]=${seeded.disabledEmail}`,
        );
        const found = (await disabled.json()) as {
          docs: { active: boolean }[];
        };
        expect(found.docs.map((doc) => doc.active)).toEqual([false]);

        // A token from before the backup, limited to its own site.
        for (const token of seeded.tokens) {
          const response = await request(
            base,
            `api-tokens API-Key ${token.key}`,
            "GET",
            "/api/pages?limit=50&depth=0",
          );
          const { docs } = (await response.json()) as {
            docs: { site: number }[];
          };
          expect(docs.length).toBeGreaterThan(0);
          expect(new Set(docs.map((doc) => doc.site))).toEqual(
            new Set([token.site]),
          );
        }

        // A preview link issued before the backup.
        const [alpha] = seeded.sites;
        const link = createPreviewToken(
          {
            v: 1,
            site: "alpha",
            collection: "pages",
            id: seeded.draftPageId,
            slug: null,
            locale: "fa",
            exp: Math.floor(Date.now() / 1000) + 300,
          },
          alpha!.previewSecret,
        );
        const preview = await fetch(
          `${base}/api/preview-content/pages/${seeded.draftPageId}?locale=fa`,
          { headers: { "x-preview-token": link } },
        );
        expect(preview.status).toBe(200);
        expect(await preview.text()).toContain("تیم ما");

        // New records get new IDs, so every sequence was restored.
        const api = await apiAs(base, owner());
        const { doc: page } = await api<{ doc: { id: number } }>(
          "POST",
          "/api/pages?locale=en",
          { site: alpha!.id, title: "تازه", slug: "after-restore" },
        );
        expect(page.id).toBeGreaterThan(seeded.draftPageId);
        const { doc: added } = await api<{ doc: { id: number } }>(
          "POST",
          "/api/media?locale=en",
          upload(await image("jpeg", 500, 300), "new.jpg", "image/jpeg", {
            site: alpha!.id,
            alt: "تازه",
          }),
        );
        expect(added.id).toBeGreaterThan(
          Math.max(...seeded.media.map((entry) => entry.id)),
        );
      },
    );
  });

  it("refuses to restore a second time over what is there", async () => {
    const again = await restore(
      targetProject,
      target,
      set,
      storage.restoreEnv(),
    ).done;
    expect(again.code, again.output).toBe(1);
    expect(again.output).toContain("The database is not empty");
  });

  it("refuses a set put together from two backups", async () => {
    const other = await backedUp(
      sourceProject,
      source,
      temporaryFolder(),
      storage.backupEnv(),
    );
    const mixed = path.join(temporaryFolder(), "mixed");
    cpSync(set, mixed, { recursive: true });
    for (const file of ["database.dump", "SHA256SUMS"]) {
      copyFileSync(path.join(other, file), path.join(mixed, file));
    }
    const empty = createDatabase().url;
    const result = await restore(
      newProject(),
      empty,
      mixed,
      storage.restoreEnv(),
    ).done;
    expect(result.code, result.output).toBe(1);
    expect(result.output).toMatch(/Changed since the backup|different backups/);
  });

  it("refuses them even with the checksums, and then the manifest, rewritten", async () => {
    const other = await backedUp(
      sourceProject,
      source,
      temporaryFolder(),
      storage.backupEnv(),
    );
    // The database of the first set; everything else of the second.
    const mixed = path.join(temporaryFolder(), path.basename(other));
    cpSync(other, mixed, { recursive: true });
    const dumpFile = path.join(mixed, "database.dump");
    copyFileSync(path.join(set, "database.dump"), dumpFile);
    expect(sha256File(dumpFile)).not.toBe(
      sha256File(path.join(other, "database.dump")),
    );
    resum(mixed);

    const refused = async (message: string) => {
      await storage.emptyTarget();
      const project = newProject();
      const empty = createDatabase().url;
      const result = await restore(project, empty, mixed, storage.restoreEnv())
        .done;
      expect(result.code, result.output).toBe(1);
      expect(result.output).toContain(message);
      expect(tableCount(empty)).toBe(0);
      expect(await storage.store("target", project).list()).toEqual([]);
    };
    await refused("parts may come from different backups");

    const manifestFile = path.join(mixed, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8")) as {
      database: { size: number; sha256: string };
    };
    manifest.database = {
      size: statSync(dumpFile).size,
      sha256: sha256File(dumpFile),
    };
    writeFileSync(manifestFile, JSON.stringify(manifest));
    resum(mixed);
    await refused("does not match manifest.json");
  });
});

/** Names an editor can give a file, which a backup must carry unchanged. */
const NAMES = [
  ["the words a tar listing uses for a link", "How to link to us.jpg"],
  [
    "a long Persian name with spaces",
    "گزارش تصویری پیشرفت پروژه ساختمانی در شهر تهران برای مشتریان گرامی شرکت.jpg",
  ],
  ["a Unicode line separator", "line\u2028separator.jpg"],
] as const;

/** Every filename column of the media rows, with the recorded sizes. */
const mediaRows = (url: string) =>
  psql(url, "SELECT json_agg(m ORDER BY m.id) FROM media m");

describe.each(["local", "s3"] as const)("an encrypted backup, %s", (kind) => {
  const storage = STORAGE[kind];

  it.each(NAMES)("restores a file named with %s", async (_what, name) => {
    await storage.reset();
    const sourceProject = newProject();
    const targetProject = newProject();
    const source = await ownedDatabase(sourceProject);
    await whileServing(
      sourceProject,
      source,
      storage.sourceEnv(),
      async (base) => {
        const api = await apiAs(base, owner());
        const { doc: site } = await api<{ doc: { id: number } }>(
          "POST",
          "/api/sites",
          { name: "alpha", slug: "alpha", defaultLocale: "en" },
        );
        const { doc } = await api<{ doc: { filename: string } }>(
          "POST",
          "/api/media?locale=en",
          upload(await image("jpeg"), name, "image/jpeg", {
            site: site.id,
            alt: "name",
          }),
        );
        expect(doc.filename).toBe(name);
      },
    );
    if (name.startsWith("گزارش")) {
      expect(Buffer.byteLength(name)).toBeGreaterThan(100);
    }

    const { identity, recipient } = ageKeys();
    const directory = temporaryFolder();
    const made = await backup(sourceProject, source, directory, {
      ...storage.backupEnv(),
      BACKUP_AGE_RECIPIENT: recipient,
    }).done;
    expect(made.code, made.output).toBe(0);
    const sealed = sets(directory).filter((file) => file.endsWith(".tar.age"));
    expect(sealed).toHaveLength(1);

    const target = createDatabase().url;
    const restored = await script(
      targetProject,
      target,
      "ops/restore",
      [path.join(directory, sealed[0]!), `identity=${identity}`],
      "",
      storage.restoreEnv(),
    ).done;
    expect(restored.code, restored.output).toBe(0);
    // Every name and recorded size, then every file's size and SHA-256.
    expect(mediaRows(target)).toBe(mediaRows(source));
    const files = await expectConsistent(
      target,
      storage.store("target", targetProject),
    );
    expect(files).toEqual(
      await expectConsistent(source, storage.store("source", sourceProject)),
    );
    expect([...files.keys()].some((key) => key.endsWith(name))).toBe(true);
  });
});

describe.each(["local", "s3"] as const)(
  "media replaced and deleted during a backup, %s",
  (kind) => {
    const storage = STORAGE[kind];

    it("is tried once more, and restores as it then was", async () => {
      await storage.reset();
      const sourceProject = newProject();
      const targetProject = newProject();
      const source = await ownedDatabase(sourceProject);
      const directory = temporaryFolder();
      const hold = temporaryFolder();
      const held = path.join(hold, "held");
      const go = path.join(hold, "go");
      const replacement = await image("jpeg", 1300, 700);

      const { result, replacedId, deletedId } = await whileServing(
        sourceProject,
        source,
        storage.sourceEnv(),
        async (base) => {
          const api = await apiAs(base, owner());
          const { doc: site } = await api<{ doc: { id: number } }>(
            "POST",
            "/api/sites",
            { name: "alpha", slug: "alpha", defaultLocale: "en" },
          );
          const add = async (name: string) =>
            (
              await api<{ doc: { id: number } }>(
                "POST",
                "/api/media?locale=en",
                upload(await image("jpeg", 1300, 700), name, "image/jpeg", {
                  site: site.id,
                  alt: name,
                }),
              )
            ).doc.id;
          const replacedId = await add("replaced.jpg");
          const deletedId = await add("deleted.jpg");

          // The first dump waits, after the snapshot and the first file check.
          const run = backup(sourceProject, source, directory, {
            ...storage.backupEnv(),
            ...shims({
              pg_dump: `case "$*" in *--snapshot=*) if [ ! -e '${held}' ]; then : > '${held}'
n=0; while [ ! -e '${go}' ] && [ $n -lt 600 ]; do sleep 0.2; n=$((n+1)); done; fi;; esac
exec "$REAL" "$@"`,
            }),
          });
          try {
            await waitUntil(() => existsSync(held), "the dump to be held");
            await api(
              "PATCH",
              `/api/media/${replacedId}?locale=en`,
              upload(replacement, "replacement.jpg", "image/jpeg", {}),
            );
            await api("DELETE", `/api/media/${deletedId}`);
          } finally {
            writeFileSync(go, "");
          }
          return { result: await run.done, replacedId, deletedId };
        },
      );

      expect(result.code, result.output).toBe(0);
      expect(result.output.match(/Trying once more/g)).toHaveLength(1);
      expect(result.output).toContain("removed during the backup");
      expect(sets(directory)).toHaveLength(1);

      const target = createDatabase().url;
      const restored = await restore(
        targetProject,
        target,
        path.join(directory, sets(directory)[0]!),
        storage.restoreEnv(),
      ).done;
      expect(restored.code, restored.output).toBe(0);
      expect(mediaRows(target)).toBe(mediaRows(source));
      expect(
        psql(target, `SELECT count(*) FROM media WHERE id = ${deletedId}`),
      ).toBe("0");
      expect(
        psql(target, `SELECT filename FROM media WHERE id = ${replacedId}`),
      ).toBe("replacement.jpg");
      // Nothing missing and nothing extra, on both sides.
      const store = storage.store("target", targetProject);
      const files = await expectConsistent(target, store);
      expect(files).toEqual(
        await expectConsistent(source, storage.store("source", sourceProject)),
      );
      const keys = [...files.keys()];
      expect(keys.filter((key) => key.includes("deleted"))).toEqual([]);
      expect(keys.filter((key) => key.includes("replaced"))).toEqual([]);
      const key = keys.find((entry) => entry.endsWith("replacement.jpg"))!;
      expect(files.get(key)).toBe(
        createHash("sha256").update(replacement).digest("hex"),
      );
    });
  },
);

describe("a backup taken while editors work", () => {
  it("matches one moment: every file it names, and no other", async () => {
    const sourceProject = newProject();
    const targetProject = newProject();
    const source = await ownedDatabase(sourceProject);
    const set = await whileServing(sourceProject, source, {}, async (base) => {
      const api = await apiAs(base, owner());
      const { doc: site } = await api<{ doc: { id: number } }>(
        "POST",
        "/api/sites",
        { name: "live", slug: "live", defaultLocale: "en" },
      );
      let working = true;
      let added = 0;
      const editor = (async () => {
        while (working) {
          await api(
            "POST",
            "/api/media?locale=en",
            upload(
              await image("jpeg", 1300, 700),
              `live-${added}.jpg`,
              "image/jpeg",
              { site: site.id, alt: "live" },
            ),
          );
          await api("POST", "/api/pages?locale=en", {
            site: site.id,
            title: `live ${added}`,
            slug: `live-${added}`,
          });
          added += 1;
        }
      })();
      try {
        while (added < 3) await new Promise((r) => setTimeout(r, 100));
        const atStart = added;
        const made = await backedUp(sourceProject, source, temporaryFolder());
        // Editing went on during the backup.
        expect(added).toBeGreaterThan(atStart);
        return made;
      } finally {
        working = false;
        await editor;
      }
    });

    const target = createDatabase().url;
    const restored = await restore(targetProject, target, set).done;
    expect(restored.code, restored.output).toBe(0);
    const files = await expectConsistent(
      target,
      localStore(path.join(targetProject, "media")),
    );
    expect(files.size).toBeGreaterThanOrEqual(3);
    expect(Number(psql(target, "SELECT count(*) FROM media"))).toBeLessThan(
      Number(psql(source, "SELECT count(*) FROM media")),
    );
  });
});

describe("a backup from before the newest migration", () => {
  it("restores with the newer version and is then migrated", async () => {
    const old = addHarness(
      createProject({
        remove: (file) => file.includes("content_model"),
      }),
    );
    const source = createDatabase().url;
    const first = await migrate(old, source).done;
    expect(first.code, first.output).toBe(0);
    psql(
      source,
      `INSERT INTO sites (name, slug, default_locale) VALUES ('Old', 'old', 'en');
       INSERT INTO pages (site_id, _status) VALUES (1, 'published');
       INSERT INTO pages_localized (title, slug, _locale, _parent_id)
         VALUES ('Old page', 'old-page', 'en', 1)`,
    );
    const set = await backedUp(old, source, temporaryFolder());
    expect((await verifySet(set)).migrations).toHaveLength(2);

    const project = newProject();
    const target = createDatabase().url;
    const restored = await restore(project, target, set).done;
    expect(restored.code, restored.output).toBe(0);
    const upgraded = await migrate(project, target).done;
    expect(upgraded.code, upgraded.output).toBe(0);
    expect(
      psql(target, "SELECT count(*) FROM payload_migrations WHERE batch > 0"),
    ).toBe("3");
    expect(
      psql(target, "SELECT slug FROM pages_localized WHERE _parent_id = 1"),
    ).toBe("old-page");
  });
});
