import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  cleanUp,
  createDatabase,
  createProject,
  dump,
  migrate,
  psql,
  start,
} from "./helpers";

const MIGRATION = "unique_slugs_redirects";

type Table = "pages" | "posts" | "projects";
type Slugs = { fa?: string; en?: string };
type Status = "draft" | "published";

const text = (value: string | undefined | null) =>
  value === undefined || value === null ? "NULL" : `'${value}'`;

/**
 * A document as Payload stores it: the main row, and its latest version, which
 * differs after a draft save.
 */
function document(
  table: Table,
  id: number,
  site: number,
  status: Status,
  slugs: Slugs,
  latest: { status?: Status; slugs?: Slugs } = {},
): string {
  const rows = (values: Slugs, insert: (locale: string) => string) =>
    Object.keys(values).map(insert).join(";");
  const versionSlugs = latest.slugs ?? slugs;
  return [
    `INSERT INTO ${table} (id, site_id, _status) VALUES (${id}, ${site}, '${status}')`,
    rows(
      slugs,
      (locale) =>
        `INSERT INTO ${table}_localized (slug, _locale, _parent_id)
         VALUES (${text(slugs[locale as keyof Slugs])}, '${locale}', ${id})`,
    ),
    `INSERT INTO _${table}_v (id, parent_id, version_site_id, version__status, latest)
     VALUES (${id}, ${id}, ${site}, '${latest.status ?? status}', true)`,
    rows(
      versionSlugs,
      (locale) =>
        `INSERT INTO _${table}_v_localized (version_slug, _locale, _parent_id)
         VALUES (${text(versionSlugs[locale as keyof Slugs])}, '${locale}', ${id})`,
    ),
  ].join(";");
}

const redirect = (id: number, site: number, from: string) =>
  `INSERT INTO redirects (id, site_id, "from", "to") VALUES (${id}, ${site}, '${from}', '/x')`;

/** Valid data that looks close to a conflict in several ways. */
const VALID = [
  document("pages", 1, 1, "published", { fa: "about", en: "about" }),
  document("pages", 2, 2, "published", { fa: "about" }),
  // A never-published draft: the main row still has the slug it started with.
  document(
    "pages",
    3,
    1,
    "draft",
    { fa: "first-name" },
    {
      slugs: { fa: "news" },
    },
  ),
  document("pages", 4, 1, "draft", { fa: "first-name" }),
  // A published page with a pending rename.
  document(
    "pages",
    5,
    1,
    "published",
    { fa: "team" },
    {
      status: "draft",
      slugs: { fa: "our-team" },
    },
  ),
  document("posts", 1, 1, "published", { fa: "about" }),
  document("projects", 1, 1, "published", { fa: "about" }),
  redirect(1, 1, "/old"),
  redirect(2, 2, "/old"),
].join(";");

const DUPLICATES = {
  "two live pages": {
    sql: [
      document("pages", 10, 1, "published", { en: "about" }),
      // Its pending rename does not free the live slug.
      document(
        "pages",
        11,
        1,
        "published",
        { en: "twin" },
        {
          status: "draft",
          slugs: { en: "other" },
        },
      ),
      document("pages", 12, 1, "published", { en: "twin" }),
    ],
    reported: [
      `language en, slug "about" is used by IDs 1 live, 10 live`,
      `slug "twin" is used by IDs 11 live, 12 live`,
    ],
  },
  "a draft and a live post": {
    sql: [
      document(
        "posts",
        10,
        1,
        "draft",
        { fa: "x" },
        { slugs: { fa: "about" } },
      ),
    ],
    reported: [`posts: site 1, language fa, slug "about"`, "1 live, 10 draft"],
  },
  "two redirects": {
    sql: [redirect(10, 1, "/old")],
    reported: [`redirects: site 1 has several redirects from "/old"`],
  },
};

describe("unique slugs migration", () => {
  let current: string;
  /** A database at the schema of the previous release, with two sites. */
  let previous: string;

  beforeAll(async () => {
    current = createProject();
    const before = createProject({
      remove: (file) =>
        file.includes(MIGRATION) || file.includes("content_model"),
    });
    const database = createDatabase();
    const result = await migrate(before, database.url).done;
    expect(result.code, result.output).toBe(0);
    expect(result.output).not.toContain(MIGRATION);
    psql(
      database.url,
      "INSERT INTO sites (id, name, slug) VALUES (1, 'a', 'a'), (2, 'b', 'b')",
    );
    previous = database.name;
  });

  afterAll(cleanUp);

  const upgraded = async () => {
    const { url } = createDatabase(previous);
    psql(url, VALID);
    const result = await migrate(current, url).done;
    expect(result.code, result.output).toBe(0);
    return url;
  };

  const keys = (url: string, table: Table) =>
    psql(
      url,
      `SELECT _parent_id, _locale, coalesce(slug_key, '-') FROM ${table}_localized ORDER BY _parent_id, _locale::text`,
    ).split("\n");

  const triggers = (url: string) =>
    psql(
      url,
      `SELECT tgrelid::regclass, tgenabled FROM pg_trigger
        WHERE tgfoid = 'public.set_live_slug_key'::regproc ORDER BY 1`,
    ).split("\n");

  /** Everything the upgrade must leave as it was. */
  const contents = (url: string) =>
    psql(
      url,
      `SELECT json_agg(t ORDER BY t.id) FROM
         (SELECT id, _parent_id, _locale, slug, title FROM pages_localized) t;
       SELECT json_agg(p ORDER BY p.id) FROM
         (SELECT id, site_id, seo_og_image_id, seo_no_index, published_at,
                 updated_at, created_at, _status FROM pages) p;
       SELECT json_agg(r ORDER BY r.id) FROM
         (SELECT id, site_id, "from", "to", type, locale, updated_at, created_at
            FROM redirects) r`,
    );

  const refusedByDatabase = (url: string, statement: string) =>
    expect(() => psql(url, statement)).toThrow(/duplicate key value/);

  it("keys the live slugs of existing documents and changes nothing else", async () => {
    const { url } = createDatabase(previous);
    psql(url, VALID);
    const before = contents(url);
    const result = await migrate(current, url).done;
    expect(result.code, result.output).toBe(0);
    expect(contents(url)).toBe(before);
    expect(keys(url, "pages")).toEqual([
      "1|en|1:about",
      "1|fa|1:about",
      "2|fa|2:about",
      "3|fa|-",
      "4|fa|-",
      "5|fa|1:team",
    ]);
    expect(keys(url, "posts")).toEqual(["1|fa|1:about"]);
    expect(keys(url, "projects")).toEqual(["1|fa|1:about"]);
    expect(triggers(url)).toEqual([
      "pages_localized|O",
      "posts_localized|O",
      "projects_localized|O",
    ]);
  });

  it("builds the same schema on a new and on an upgraded database", async () => {
    const fresh = createDatabase();
    const result = await migrate(current, fresh.url).done;
    expect(result.code, result.output).toBe(0);
    const url = await upgraded();
    expect(dump(url, "--schema-only")).toBe(dump(fresh.url, "--schema-only"));
  });

  for (const [name, { sql, reported }] of Object.entries(DUPLICATES)) {
    for (const runner of ["the locked runner", "payload migrate"]) {
      it(`refuses ${name} through ${runner} and changes nothing`, async () => {
        const { url } = createDatabase(previous);
        psql(url, [VALID, ...sql].join(";"));
        const before = dump(url);
        const run =
          runner === "payload migrate"
            ? start(current, url, ["migrate"])
            : migrate(current, url);
        const result = await run.done;
        expect(result.code, result.output).not.toBe(0);
        for (const message of reported) {
          expect(result.output).toContain(message);
        }
        expect(dump(url)).toBe(before);
      });
    }
  }

  /** Another session inside a transaction that has read `table`. */
  const holdTable = async (url: string, table: string) => {
    const child = spawn(
      "psql",
      ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", url],
      { stdio: ["pipe", "ignore", "pipe"] },
    );
    const closed = new Promise((resolve) => child.on("close", resolve));
    child.stdin.write(`BEGIN; LOCK TABLE ${table} IN ACCESS SHARE MODE;\n`);
    let released = false;
    const release = async () => {
      if (!released) child.stdin.end("COMMIT;\n");
      released = true;
      await closed;
    };
    const held = () =>
      psql(
        url,
        `SELECT count(*) FROM pg_locks WHERE granted
           AND relation = '${table}'::regclass AND mode = 'AccessShareLock'
           AND pid <> pg_backend_pid()`,
      ) !== "0";
    for (let i = 0; !held(); i += 1) {
      if (i > 100) {
        await release();
        throw new Error(`Could not lock ${table}.`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return release;
  };

  it("gives up on a locked table without changing anything, then succeeds", async () => {
    const { url } = createDatabase(previous);
    psql(url, VALID);
    const before = dump(url);
    const release = await holdTable(url, "pages_localized");
    try {
      const started = Date.now();
      const refused = await migrate(current, url).done;
      // The migration waits 30 seconds for the table.
      expect(Date.now() - started).toBeGreaterThanOrEqual(30_000);
      expect(refused.code, refused.output).not.toBe(0);
      expect(refused.output).toContain("lock timeout");
      expect(dump(url)).toBe(before);
    } finally {
      await release();
    }
    const retry = await migrate(current, url).done;
    expect(retry.code, retry.output).toBe(0);
    expect(keys(url, "pages")).toContain("1|fa|1:about");
  });

  it("keeps its triggers and indexes through a dump and restore", async () => {
    const source = await upgraded();
    const directory = mkdtempSync(path.join(tmpdir(), "cms-restore-"));
    try {
      const file = path.join(directory, "dump.sql");
      writeFileSync(file, dump(source));
      const { url } = createDatabase();
      execFileSync(
        "psql",
        ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", url, "-f", file],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      expect(triggers(url)).toEqual(triggers(source));
      expect(keys(url, "pages")).toEqual(keys(source, "pages"));
      refusedByDatabase(
        url,
        "UPDATE pages_localized SET slug = 'about' WHERE _parent_id = 5",
      );
      refusedByDatabase(url, redirect(9, 1, "/old"));
      psql(
        url,
        "UPDATE pages_localized SET slug = 'crew' WHERE _parent_id = 5",
      );
      expect(keys(url, "pages")).toContain("5|fa|1:crew");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("warns about a disabled trigger and stale keys, and says how to fix them", async () => {
    const url = await upgraded();
    psql(
      url,
      `ALTER TABLE pages_localized DISABLE TRIGGER pages_live_slug_key;
       UPDATE pages_localized SET slug = 'moved' WHERE _parent_id = 5`,
    );
    const check = await migrate(current, url, "check").done;
    expect(check.code, check.output).toBe(0);
    expect(check.output).toContain("pages_localized");
    expect(check.output).toContain("UPDATE pages_localized SET slug = slug;");
    psql(
      url,
      `ALTER TABLE pages_localized ENABLE TRIGGER pages_live_slug_key;
       UPDATE pages_localized SET slug = slug`,
    );
    const fixed = await migrate(current, url, "check").done;
    expect(fixed.output).not.toContain(
      "UPDATE pages_localized SET slug = slug",
    );
  });
});
