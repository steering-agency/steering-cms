import { spawn } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONTENT_MODEL_MIGRATION } from "@/content/legacyEnglish";
import {
  addHarness,
  cleanUp,
  createDatabase,
  createProject,
  dump,
  migrate,
  psql,
  script,
  start,
} from "./helpers";

const SITE = `
  INSERT INTO sites (id, name, slug, default_locale, active)
  VALUES (1, 'Example', 'example', 'en', true);
`;

const MENU = `
  INSERT INTO navigation (id, site_id) VALUES (2, 1);
  INSERT INTO navigation_items (id, _order, _parent_id, type, url)
  VALUES ('menu-1', 1, 2, 'external', 'https://example.test/menu');
  INSERT INTO navigation_items_localized (_parent_id, _locale, label)
  VALUES ('menu-1', 'en', 'Menu'), ('menu-1', 'fa', 'فهرست');
`;

const CONTENT = `
  INSERT INTO pages (id, site_id, _status) VALUES (3, 1, 'published');
  INSERT INTO pages_localized (_parent_id, _locale, title, slug)
  VALUES (3, 'en', 'Example page', 'example-page'), (3, 'fa', 'نمونه', 'example-page');
  INSERT INTO site_settings (id, site_id) VALUES (4, 1);
  INSERT INTO site_settings_localized (_parent_id, _locale, site_title)
  VALUES (4, 'en', 'Example'), (4, 'fa', 'نمونه');
  INSERT INTO footer (id, site_id) VALUES (5, 1);
  INSERT INTO footer_localized (_parent_id, _locale, copyright)
  VALUES (5, 'en', 'Rights'), (5, 'fa', 'حقوق');
`;

describe("content model migration", () => {
  let legacy: string;
  let current: string;

  beforeAll(async () => {
    current = addHarness(createProject());
    const before = createProject({
      remove: (file) => file.includes(CONTENT_MODEL_MIGRATION),
    });
    const database = createDatabase();
    const result = await migrate(before, database.url).done;
    expect(result.code, result.output).toBe(0);
    psql(database.url, SITE);
    legacy = database.name;
  });

  afterAll(cleanUp);

  it("keeps localized rows and publishes valid singleton records with history and no approval", async () => {
    const { url } = createDatabase(legacy);
    psql(url, MENU + CONTENT);
    const localized = (url: string) =>
      psql(
        url,
        `
      SELECT title FROM pages_localized WHERE _parent_id = 3 ORDER BY _locale;
      SELECT label FROM navigation_items_localized WHERE _parent_id = 'menu-1' ORDER BY _locale;
      SELECT site_title FROM site_settings_localized WHERE _parent_id = 4 ORDER BY _locale;
      SELECT copyright FROM footer_localized WHERE _parent_id = 5 ORDER BY _locale;
    `,
      );
    const original = localized(url);
    const upgrade = await migrate(current, url).done;
    expect(upgrade.code, upgrade.output).toBe(0);
    expect(localized(url)).toBe(original);
    expect(psql(url, "SELECT id, site_id, template FROM pages")).toBe(
      "3|1|standard",
    );

    for (const [table, id] of [
      ["navigation", 2],
      ["site_settings", 4],
      ["footer", 5],
    ] as const) {
      expect(
        psql(
          url,
          `SELECT id, site_id, _status, approvals IS NULL FROM ${table}`,
        ),
      ).toBe(`${id}|1|published|t`);
      expect(
        psql(
          url,
          `SELECT parent_id, version_site_id, version__status, version_approvals IS NULL
        FROM _${table}_v`,
        ),
      ).toBe(`${id}|1|published|t`);
    }

    const fresh = createDatabase();
    const freshRun = await migrate(current, fresh.url).done;
    expect(freshRun.code, freshRun.output).toBe(0);
    expect(dump(url, "--schema-only")).toBe(dump(fresh.url, "--schema-only"));
    const beforeRerun = dump(url);
    const repeat = await migrate(current, url).done;
    expect(repeat.code, repeat.output).toBe(0);
    expect(dump(url)).toBe(beforeRerun);

    const credentials = start(current, url, [
      "run",
      "src/ops-harness.ts",
      "token-site=1",
    ]);
    const result = await credentials.done;
    expect(result.code, result.output).toBe(0);
    const key = JSON.parse(result.output.split("HARNESS ")[1]!.split("\n")[0]!)
      .apiKey as string;
    const server = start(current, url, ["run", "src/ops-harness.ts", "serve"], {
      CMS_DEFAULT_LOCALE: "en",
      CMS_JOBS_AUTORUN: "false",
    });
    try {
      await server.waitFor("HARNESS");
      const port = JSON.parse(
        server.output().split("HARNESS ")[1]!.split("\n")[0]!,
      ).port as number;
      for (const [locale, title] of [
        ["en", "Example page"],
        ["fa", null],
        ["all", { en: "Example page", fa: null }],
      ] as const) {
        const response = await fetch(
          `http://127.0.0.1:${port}/api/pages/3?locale=${locale}&depth=0`,
          {
            headers: { Authorization: `api-tokens API-Key ${key}` },
          },
        );
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          id: 3,
          site: 1,
          languages: ["en"],
          title,
        });
      }
    } finally {
      server.kill();
      await server.done;
    }
  }, 60_000);

  it.each([
    [
      "empty menu",
      "INSERT INTO navigation (id, site_id) VALUES (2, 1)",
      "visible link",
    ],
    [
      "missing English label",
      MENU + "DELETE FROM navigation_items_localized WHERE _locale = 'en'",
      "English label",
    ],
  ])(
    "refuses a legacy %s without changing schema or data",
    async (_label, seed, reason) => {
      const { url } = createDatabase(legacy);
      psql(url, seed);
      const original = dump(url);
      const result = await migrate(current, url).done;
      expect(result.code).toBe(1);
      expect(result.output).toContain("Navigation 2 (site 1)");
      expect(result.output).toContain(reason);
      expect(dump(url)).toBe(original);
    },
  );

  it("preserves only the unchanged B1 English publication when B2 adds required fields", async () => {
    const { url } = createDatabase(legacy);
    psql(
      url,
      "INSERT INTO sites (id,name,slug,default_locale,active) VALUES (2,'Other','other','en',true)",
    );
    for (const [table, extra] of [
      ["posts", "excerpt"],
      ["projects", "summary"],
    ] as const) {
      psql(
        url,
        `
        INSERT INTO ${table} (site_id, _status) VALUES (1, 'published'), (1, 'published');
        INSERT INTO ${table}_localized (_parent_id, _locale, title, slug, ${extra}) VALUES
          (1, 'en', 'Legacy English', 'legacy-english', 'English body'),
          (1, 'fa', 'متن قبلی', 'legacy-english', 'متن'),
          (2, 'en', 'Missing publication proof', 'unverified', 'Not eligible');
        INSERT INTO _${table}_v (parent_id, version_site_id, version_created_at, version_updated_at, version__status, latest)
          SELECT id, site_id, created_at, updated_at, 'published', true FROM ${table} WHERE id = 1;
        INSERT INTO _${table}_v_localized (_parent_id, _locale, version_title, version_slug, version_${extra})
          SELECT 1, _locale, title, slug, ${extra} FROM ${table}_localized WHERE _parent_id = 1;
      `,
      );
    }
    const upgrade = await migrate(current, url).done;
    expect(upgrade.code, upgrade.output).toBe(0);
    const credentials = async (...args: string[]) => {
      const result = await start(current, url, [
        "run",
        "src/ops-harness.ts",
        ...args,
      ]).done;
      expect(result.code, result.output).toBe(0);
      return JSON.parse(result.output.split("HARNESS ")[1]!.split("\n")[0]!);
    };
    const own = await credentials("token-site=1");
    const other = await credentials("token-site=2");
    const email = "upgrade-reviewer@example.test";
    const password = "compatibility-review-password";
    const registered = await script(
      current,
      url,
      "ops/bootstrap-admin",
      ["bootstrap", email],
      `${password}\n`,
    ).done;
    expect(registered.code, registered.output).toBe(0);
    const server = start(current, url, ["run", "src/ops-harness.ts", "serve"], {
      CMS_DEFAULT_LOCALE: "en",
      CMS_EXTENSIONS: "projects",
      CMS_JOBS_AUTORUN: "false",
    });
    try {
      await server.waitFor("HARNESS");
      const { port } = JSON.parse(
        server.output().split("HARNESS ")[1]!.split("\n")[0]!,
      );
      const request = (
        path: string,
        authorization?: string,
        method = "GET",
        data?: object,
      ) =>
        fetch(`http://127.0.0.1:${port}/api/${path}`, {
          method,
          headers: {
            "Content-Type": "application/json",
            ...(authorization ? { Authorization: authorization } : {}),
          },
          body: data && JSON.stringify(data),
        });
      const login = await request("users/login", undefined, "POST", {
        email,
        password,
      });
      expect(login.status).toBe(200);
      const admin = `JWT ${(await login.json()).token}`;
      const website = `api-tokens API-Key ${own.apiKey}`;
      for (const collection of ["posts", "projects"]) {
        const path = `${collection}/1`;
        const read = (locale: string) =>
          request(`${path}?locale=${locale}`, website).then((res) =>
            res.json(),
          );
        expect(await read("en"), collection).toMatchObject({
          title: "Legacy English",
          languages: ["en"],
        });
        expect(await read("all")).toMatchObject({
          title: { en: "Legacy English", fa: null },
          languages: ["en"],
        });
        expect(await read("fa")).toMatchObject({ title: null });
        expect([403, 404]).toContain(
          (await request(path, `api-tokens API-Key ${other.apiKey}`)).status,
        );
        expect(
          (
            await request(`${collection}/2?locale=en`, website).then((res) =>
              res.json(),
            )
          ).title,
        ).toBeNull();

        const pending = await request(
          `${path}?locale=en&draft=true`,
          admin,
          "PATCH",
          { title: "Private change", _status: "draft" },
        );
        expect(pending.status, await pending.text()).toBe(200);
        expect(await read("en")).toMatchObject({ title: "Legacy English" });
        const republish = await request(`${path}?locale=en`, admin, "PATCH", {
          _status: "published",
        });
        expect(republish.status, await republish.text()).toBe(400);
        expect(await read("en")).toMatchObject({ title: "Legacy English" });
        const forged = {
          site: 1,
          slug: `new-${collection}`,
          title: "New incomplete",
          _status: "published",
          approvals: null,
          createdAt: "2020-01-01T00:00:00.000Z",
          updatedAt: "2020-01-01T00:00:00.000Z",
        };
        const rejected = await request(
          `${collection}?locale=en`,
          admin,
          "POST",
          forged,
        );
        expect(rejected.status, await rejected.text()).toBe(400);
        const draft = await request(
          `${collection}?locale=en&draft=true`,
          admin,
          "POST",
          { ...forged, _status: "draft" },
        );
        expect(draft.status).toBe(201);
        const { id } = (await draft.json()).doc;
        expect([403, 404]).toContain(
          (await request(`${collection}/${id}?locale=en&draft=true`, website))
            .status,
        );
        expect(
          (
            await request(`${path}?locale=en`, website, "PATCH", {
              _status: "published",
            })
          ).status,
        ).toBe(403);

        // A historical timestamp alone cannot authorize a different live value.
        psql(
          url,
          `UPDATE ${collection}_localized SET title = 'Different live value' WHERE _parent_id = 1 AND _locale = 'en'`,
        );
        expect(await read("en")).toMatchObject({ title: null, languages: [] });
      }
    } finally {
      server.kill();
      await server.done;
    }
  }, 60_000);

  it("checks again after a concurrent edit that began before the migration lock", async () => {
    const { url } = createDatabase(legacy);
    psql(url, MENU);
    const child = spawn("psql", [
      "-X",
      "-q",
      "-A",
      "-t",
      "-v",
      "ON_ERROR_STOP=1",
      "-d",
      url,
    ]);
    const closed = new Promise((resolve) => child.once("close", resolve));
    try {
      const started = new Promise<void>((resolve, reject) => {
        child.stdout.on("data", (data: Buffer) => {
          if (data.toString().includes("write-ready")) resolve();
        });
        child.once("error", reject);
        child.once("close", () =>
          reject(new Error("Concurrent writer exited.")),
        );
      });
      child.stdin.write(
        "BEGIN; DELETE FROM navigation_items_localized WHERE _locale = 'en'; SELECT 'write-ready';\n",
      );
      await started;
      const migration = migrate(current, url);
      await migration.waitFor(`Migrating: ${CONTENT_MODEL_MIGRATION}`);
      child.stdin.end("COMMIT;\n");
      const result = await migration.done;
      expect(result.code).toBe(1);
      expect(result.output).toContain("English label");
      expect(psql(url, "SELECT to_regclass('public.categories') IS NULL")).toBe(
        "t",
      );
      expect(psql(url, "SELECT label FROM navigation_items_localized")).toBe(
        "فهرست",
      );
    } finally {
      child.stdin.end();
      child.kill();
      await closed;
    }
  }, 30_000);
});
