import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { defaultLocaleOf } from "@/lib/locales";
import { publishedFields } from "./fixtures";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";
const PARALLEL = 20;

type Saved = {
  status: number;
  id?: number;
  errors: { path?: string; message: string }[];
  message: string;
};

type Doc = {
  id: number;
  slug?: unknown;
  site?: unknown;
  _status?: string;
  slugKey?: unknown;
};

type Locale = "fa" | "en";
type ContentCollection = "pages" | "posts" | "projects";

describe("unique slugs and redirects", () => {
  let payload: Payload;
  let token: string;
  let siteA: number;
  let siteB: number;
  let apiKey: string;
  let slugLocale: Locale;
  const suffix = Date.now();
  const slug = (name: string) => `u-${name}-${suffix}`;
  const extraByKey = new Map<
    string,
    Awaited<ReturnType<typeof publishedFields>>
  >();

  const createSite = async (name: string) =>
    (
      await payload.create({
        collection: "sites",
        data: {
          name,
          slug: `${name}-${suffix}`,
          locales: ["fa", "en"],
          defaultLocale: "en",
        },
        overrideAccess: true,
      })
    ).id;

  beforeAll(async () => {
    payload = await getTestPayload();
    slugLocale = defaultLocaleOf(payload.config);
    siteA = await createSite("uniq-a");
    siteB = await createSite("uniq-b");
    for (const site of [siteA, siteB]) {
      for (const collection of ["pages", "posts", "projects"] as const) {
        extraByKey.set(
          `${collection}:${site}`,
          await publishedFields(payload, collection, site),
        );
      }
    }
    const email = `super-uniq-${suffix}@example.com`;
    await payload.create({
      collection: "users",
      data: { email, password, role: "super-admin" },
      overrideAccess: true,
    });
    token = await login(payload, email, password);
    const apiToken = (await payload.create({
      collection: "api-tokens",
      data: { name: "uniq", site: siteA, enableAPIKey: true },
      overrideAccess: true,
    } as never)) as unknown as { apiKey: string };
    apiKey = apiToken.apiKey;
  }, 120_000);

  // ---- REST calls, as the admin panel makes them ----

  const send = async (
    method: string,
    path: string,
    body?: object,
  ): Promise<Saved> => {
    const response = await rest(path, {
      token,
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = (await response.json()) as {
      doc?: { id: number };
      message?: string;
      errors?: {
        message: string;
        data?: { errors?: { path: string; message: string }[] };
      }[];
    };
    return {
      status: response.status,
      id: json.doc?.id,
      message: json.message ?? json.errors?.[0]?.message ?? "",
      errors: (json.errors ?? []).flatMap(
        (error) => error.data?.errors ?? [{ message: error.message }],
      ),
    };
  };

  const data = (value: string, site: number, extra: object = {}) => ({
    title: value,
    summary: "s",
    slug: value,
    site,
    ...extra,
  });

  const create = (
    value: string,
    options: {
      site?: number;
      collection?: ContentCollection;
      locale?: Locale | "all";
      status?: "draft" | "published";
    } = {},
  ) => {
    const {
      site = siteA,
      collection = "pages",
      locale = "all",
      status = "draft",
    } = options;
    const extra = extraByKey.get(`${collection}:${site}`) ?? {};
    const localizedExtra =
      "client" in extra && typeof extra.client === "string"
        ? { ...extra, client: { fa: extra.client, en: extra.client } }
        : extra;
    const body =
      locale === "all"
        ? {
            ...localizedExtra,
            title: { fa: value, en: value },
            summary: { fa: "s", en: "s" },
            slug: { fa: value, en: value },
            site,
            _status: status,
          }
        : data(value, site, { ...extra, _status: status });
    return send(
      "POST",
      `/api/${collection}?locale=${locale}${status === "draft" ? "&draft=true" : ""}`,
      body,
    );
  };

  const created = async (
    value: string,
    options: Parameters<typeof create>[1] = {},
  ): Promise<number> => {
    const result = await create(value, options);
    expect(result.status, `create ${value}: ${result.message}`).toBe(201);
    return result.id!;
  };

  const update = (
    id: number,
    body: object,
    query = `locale=${slugLocale}`,
    collection: ContentCollection = "pages",
  ) => send("PATCH", `/api/${collection}/${id}?${query}`, body);

  const draftRename = (
    id: number,
    value: string,
    locale: Locale = slugLocale,
  ) => update(id, { slug: value }, `locale=${locale}&draft=true`);

  const publish = (
    id: number,
    body: object = {},
    locale: Locale = slugLocale,
  ) => update(id, { ...body, _status: "published" }, `locale=${locale}`);

  const bulk = (
    ids: number[],
    body: object,
    query = `locale=${slugLocale}`,
    collection: ContentCollection | "redirects" = "pages",
  ) =>
    send(
      "PATCH",
      `/api/${collection}?${query}&${ids
        .map((id, index) => `where[id][in][${index}]=${id}`)
        .join("&")}`,
      body,
    );

  const expectTaken = (result: Saved, path = "slug") => {
    expect(result.status, result.message).toBe(400);
    expect(result.errors.map((error) => error.path)).toContain(path);
    expect(result.errors.map((error) => error.message).join(" ")).toContain(
      "already used",
    );
  };

  // ---- what is stored ----

  const latest = async (
    id: number,
    collection: ContentCollection = "pages",
    draft = true,
  ): Promise<Doc> =>
    (await payload.findByID({
      collection,
      id,
      draft,
      locale: "all",
      depth: 0,
      overrideAccess: true,
      showHiddenFields: true,
    })) as unknown as Doc;

  const holders = async (
    value: string,
    collection: ContentCollection = "pages",
    locale: Locale = "fa",
  ) => {
    const found = await payload.find({
      collection,
      locale,
      fallbackLocale: false,
      draft: true,
      pagination: false,
      depth: 0,
      overrideAccess: true,
      where: { slug: { equals: value } },
    });
    return found.docs.map((doc) => doc.id);
  };

  const query = async (statement: ReturnType<typeof sql>) =>
    (
      (await (
        payload.db as unknown as {
          drizzle: { execute: (s: unknown) => Promise<{ rows: unknown[] }> };
        }
      ).drizzle.execute(statement)) as { rows: Record<string, unknown>[] }
    ).rows;

  const slugKeys = async (id: number) =>
    Object.fromEntries(
      (
        await query(
          sql`SELECT _locale, slug_key FROM pages_localized WHERE _parent_id = ${id}`,
        )
      ).map((row) => [String(row._locale), row.slug_key]),
    );

  // ---- parallel writes ----

  for (const status of ["draft", "published"] as const) {
    it(`keeps one of ${PARALLEL} parallel ${status} creates of a slug`, async () => {
      const value = slug(`race-${status}`);
      const started = Date.now();
      const results = await Promise.all(
        Array.from({ length: PARALLEL }, () => create(value, { status })),
      );
      expect(Date.now() - started).toBeLessThan(30_000);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      const refused = results.filter((r) => r.status !== 201);
      for (const result of refused) expectTaken(result);
      expect(await holders(value)).toHaveLength(1);
    });
  }

  it("keeps one of 20 parallel creates of a redirect", async () => {
    const from = `/${slug("redirect-race")}`;
    const results = await Promise.all(
      Array.from({ length: PARALLEL }, () =>
        send("POST", "/api/redirects", { from, to: "/x", site: siteA }),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    for (const result of results.filter((r) => r.status !== 201)) {
      expect(result.status, result.message).toBe(400);
      expect(result.errors.map((error) => error.path)).toContain("from");
    }
    const found = await payload.count({
      collection: "redirects",
      where: { from: { equals: from } },
    });
    expect(found.totalDocs).toBe(1);
  });

  // ---- drafts ----

  it("refuses a draft renamed to another draft's slug", async () => {
    await created(slug("d1"));
    const second = await created(slug("d2"));
    expectTaken(await draftRename(second, slug("d1")));
    expect(await holders(slug("d1"))).toHaveLength(1);
    expect(await holders(slug("d2"))).toEqual([second]);
  });

  it("refuses two pending renames of published pages to one slug", async () => {
    const first = await created(slug("p1"), { status: "published" });
    const second = await created(slug("p2"), { status: "published" });
    expect((await draftRename(first, slug("p-new"))).status).toBe(200);
    expectTaken(await draftRename(second, slug("p-new")));
  });

  it("reserves both the live and the pending slug of a page", async () => {
    const id = await created(slug("about"), { status: "published" });
    expect((await draftRename(id, slug("about-us"))).status).toBe(200);
    for (const value of [slug("about"), slug("about-us")]) {
      expectTaken(await create(value));
      expectTaken(await create(value, { status: "published" }));
    }
    expect((await publish(id)).status).toBe(200);
    expect((await create(slug("about"))).status).toBe(201);
  });

  it("frees a slug that a never-published draft no longer has", async () => {
    const id = await created(slug("c2"));
    expect((await draftRename(id, slug("c2-renamed"))).status).toBe(200);
    expect((await create(slug("c2"), { status: "published" })).status).toBe(
      201,
    );
  });

  // ---- scope ----

  it("allows one slug on two sites and in three collections, not twice by language", async () => {
    const value = slug("scope");
    for (const status of ["published", "draft"] as const) {
      const name = `${value}-${status}`;
      await created(name, { status });
      await created(name, { status, site: siteB });
      await created(name, { status, collection: "posts" });
      await created(name, { status, collection: "projects" });
      expectTaken(await create(name, { status, locale: "en" }));
    }
  });

  // ---- every write path ----

  it("gives a duplicated page a new slug in every language", async () => {
    const value = slug("dup");
    const id = await created(value, { status: "published" });
    const english = { title: "en", summary: "s" };
    expect((await publish(id, english, "en")).status).toBe(200);

    const copies: Doc[] = [];
    for (let i = 0; i < 2; i += 1) {
      const result = await send(
        "POST",
        `/api/pages/${id}/duplicate?locale=fa&draft=true`,
        { _status: "draft" },
      );
      expect(result.status, result.message).toBe(200);
      copies.push(await latest(result.id!));
    }
    const slugs = copies.map((copy) => copy.slug as { fa: string; en: string });
    for (const copy of slugs) {
      const ending = /-copy-([0-9a-f]{4})$/.exec(copy.fa);
      expect(ending, copy.fa).not.toBeNull();
      expect(copy.fa).toBe(`${value}-copy-${ending![1]}`);
      expect(copy.en).toBe(copy.fa);
    }
    expect(slugs[0]!.fa).not.toBe(slugs[1]!.fa);
  });

  it("refuses publishing when the other language's slug is live elsewhere", async () => {
    const value = slug("other-lang");
    const live = await created(slug("other-lang-live"), {
      status: "published",
    });
    const draft = await created(value);
    // Stored before slugs were shared: a live page with its own English slug.
    await query(
      sql`UPDATE pages_localized SET slug = ${value}
           WHERE _parent_id = ${live} AND _locale = 'en'`,
    );

    const result = await publish(draft, {}, "fa");
    expectTaken(result);
    expect(result.errors.map((error) => error.message).join(" ")).toContain(
      "en",
    );
    expect((await latest(draft, "pages", false))._status).toBe("draft");
    expect((await slugKeys(live)).en).toBe(`${siteA}:${value}`);
  });

  it("refuses restoring a version whose slug was taken since", async () => {
    const id = await created(slug("r-old"), { status: "published" });
    expect((await publish(id, { slug: slug("r-new") })).status).toBe(200);
    const versions = await payload.findVersions({
      collection: "pages",
      where: { parent: { equals: id } },
      sort: "createdAt",
      locale: "all",
      overrideAccess: true,
    });
    const oldest = versions.docs[0]!.id;
    const restore = (draft: boolean) =>
      send("POST", `/api/pages/versions/${oldest}?draft=${draft}`);

    const other = await created(slug("r-old"));
    expectTaken(await restore(false));
    expectTaken(await restore(true));
    expect(await holders(slug("r-new"))).toEqual([id]);

    expect((await draftRename(other, slug("r-free"))).status).toBe(200);
    const restored = await restore(false);
    expect(restored.status, restored.message).toBe(200);
    expect((await slugKeys(id)).fa).toBe(`${siteA}:${slug("r-new")}`);
    expect((await latest(id)).slug).toMatchObject({ fa: slug("r-old") });
  });

  it("keeps the slug reserved while unpublished and keys it on republishing", async () => {
    const value = slug("unpub");
    const id = await created(value, { status: "published" });
    expect((await slugKeys(id)).fa).toBe(`${siteA}:${value}`);
    const unpublished = await update(id, { _status: "draft" });
    expect(unpublished.status, unpublished.message).toBe(200);
    expect((await slugKeys(id)).fa ?? null).toBeNull();
    expectTaken(await create(value, { status: "published" }));
    expect((await publish(id)).status).toBe(200);
    expect((await slugKeys(id)).fa).toBe(`${siteA}:${value}`);
  });

  it("checks every language of a locale=all write", async () => {
    await created(slug("all-en"), { locale: "en", status: "published" });
    const id = await created(slug("all-own"), { status: "published" });
    const refused = await update(
      id,
      {
        slug: { fa: slug("all-en"), en: slug("all-fa") },
        _status: "published",
      },
      "locale=all",
    );
    expectTaken(refused);
    expect(await holders(slug("all-fa"))).toEqual([]);
    const accepted = await update(
      id,
      {
        // Every language has the slug, so publishing all of them needs titles.
        title: { fa: "fa", en: "en" },
        slug: { fa: slug("all-fa"), en: slug("all-en2") },
        _status: "published",
      },
      "locale=all",
    );
    expect(accepted.status, accepted.message).toBe(200);
  });

  for (const status of ["draft", "published"] as const) {
    it(`never stores one slug twice from a bulk edit of ${status} pages`, async () => {
      const ids = [
        await created(slug(`bulk-${status}-1`), { status }),
        await created(slug(`bulk-${status}-2`), { status }),
        await created(slug(`bulk-${status}-3`), { status }),
      ];
      const value = slug(`bulk-${status}-same`);
      const result = await bulk(
        ids,
        { slug: value, _status: status },
        `locale=${slugLocale}${status === "draft" ? "&draft=true" : ""}`,
      );
      expect(result.status, result.message).toBe(400);
      // At most the one document that claimed the slug first.
      expect((await holders(value)).length).toBeLessThanOrEqual(1);
      expect(result.errors.length).toBeGreaterThanOrEqual(2);
    });
  }

  it("leaves a page alone when a bulk edit would give it a taken slug", async () => {
    await created(slug("bulk-taken"), { status: "published" });
    const id = await created(slug("bulk-free"), { status: "published" });
    const result = await bulk([id], {
      slug: slug("bulk-taken"),
      _status: "published",
    });
    expect(result.status).toBe(400);
    expect((await latest(id)).slug).toMatchObject({ fa: slug("bulk-free") });
  });

  it("allows a bulk edit that changes no slug", async () => {
    const ids = [
      await created(slug("bulk-ok-1")),
      await created(slug("bulk-ok-2"), { site: siteB }),
    ];
    const published = await bulk(ids, { _status: "published" });
    expect(published.status, published.message).toBe(200);
    for (const id of ids) {
      expect((await latest(id, "pages", false))._status).toBe("published");
    }
    // The same slug for documents of different sites is not a conflict.
    const same = await bulk(ids, {
      slug: slug("bulk-both"),
      _status: "published",
    });
    expect(same.status, same.message).toBe(200);
    expect(await holders(slug("bulk-both"))).toHaveLength(2);
  });

  it("refuses a move to another site, with a taken slug or a free one", async () => {
    await created(slug("move"), { site: siteB, status: "published" });
    const id = await created(slug("move"), { status: "published" });

    for (const extra of [{}, { slug: slug("move-2") }]) {
      const result = await publish(id, { site: siteB, ...extra });
      expect(result.status, result.message).toBe(400);
      expect(result.errors.map((error) => error.path)).toContain("site");
    }
    expect((await slugKeys(id)).fa).toBe(`${siteA}:${slug("move")}`);
    expect(await holders(slug("move-2"))).toEqual([]);
  });

  // ---- the database on its own ----

  it("refuses a second live slug even without the application check", async () => {
    const value = slug("db-only");
    await created(value, { status: "published" });
    const other = await created(slug("db-only-2"), { status: "published" });
    await expect(
      query(
        sql`UPDATE pages_localized SET slug = ${value} WHERE _parent_id = ${other}`,
      ),
    ).rejects.toMatchObject({ cause: { code: "23505" } });
  });

  it("refuses a second redirect even without the application check", async () => {
    const from = `/${slug("db-redirect")}`;
    await payload.create({
      collection: "redirects",
      data: { from, to: "/x", type: "301", site: siteA },
    });
    await expect(
      query(
        sql`INSERT INTO redirects (site_id, "from", "to") VALUES (${siteA}, ${from}, '/y')`,
      ),
    ).rejects.toMatchObject({ cause: { code: "23505" } });
    const other = await send("POST", "/api/redirects", {
      from,
      to: "/x",
      site: siteB,
    });
    expect(other.status, other.message).toBe(201);
  });

  it("leaves both redirects alone when a bulk edit gives them one path", async () => {
    const make = async (name: string) =>
      (
        await payload.create({
          collection: "redirects",
          data: { from: `/${slug(name)}`, to: "/x", type: "301", site: siteA },
          draft: false,
        })
      ).id;
    const ids = [await make("br-1"), await make("br-2"), await make("br-3")];
    const from = `/${slug("br-same")}`;
    const result = await bulk(ids, { from }, "locale=fa", "redirects");
    expect(result.status, result.message).toBe(400);
    const found = await payload.count({
      collection: "redirects",
      where: { from: { equals: from } },
    });
    expect(found.totalDocs).toBeLessThanOrEqual(1);
  });

  // ---- the hidden column ----

  it("keeps slugKey closed to reads, queries and writes", async () => {
    const value = slug("hidden");
    const id = await created(value, { status: "published" });
    const read = await rest(`/api/pages/${id}?locale=en`, { apiKey });
    expect(read.status).toBe(200);
    expect(Object.keys((await read.json()) as object)).not.toContain("slugKey");
    const asAdmin = await rest(`/api/pages/${id}?locale=en`, { token });
    expect(Object.keys((await asAdmin.json()) as object)).not.toContain(
      "slugKey",
    );
    for (const auth of [{ apiKey }, { token }]) {
      const queried = await rest(
        `/api/pages?where[slugKey][equals]=${siteA}:${value}`,
        auth,
      );
      expect(queried.status).toBe(400);
    }
    expect((await publish(id, { slugKey: "0:forged" })).status).toBe(200);
    expect((await slugKeys(id)).fa).toBe(`${siteA}:${value}`);
  });

  // ---- the lock ----

  /** Holds the lock a save of this collection and site takes. */
  const holdLock = async (collection: string, site: number) => {
    const { pool } = payload.db as unknown as {
      pool: {
        connect: () => Promise<{
          query: (
            text: string,
            values?: unknown[],
          ) => Promise<{ rows: Record<string, unknown>[] }>;
          release: () => void;
        }>;
      };
    };
    const client = await pool.connect();
    const key = [`cms-slug:${collection}`, site];
    await client.query("SELECT pg_advisory_lock(hashtext($1), $2)", key);
    return {
      /** Sessions queued behind this lock. */
      waiting: async () =>
        Number(
          (
            await client.query(
              `SELECT count(*)::int AS n FROM pg_locks
                WHERE locktype = 'advisory' AND NOT granted AND objsubid = 2
                  AND objid = $2::integer::oid AND classid = hashtext($1)::oid`,
              key,
            )
          ).rows[0]!.n,
        ),
      release: async () => {
        await client.query("SELECT pg_advisory_unlock(hashtext($1), $2)", key);
        client.release();
      },
    };
  };

  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("locks one collection of one site inside the save's transaction", async () => {
    const lock = await holdLock("pages", siteA);
    let done = false;
    const waiting = create(slug("lock-a")).then((result) => {
      done = true;
      return result;
    });
    try {
      await pause(1500);
      expect(done).toBe(false);
      expect(await lock.waiting()).toBe(1);
      // Other sites (and other collections on them) are not held back.
      await created(slug("lock-b"), { site: siteB });
      await created(slug("lock-post"), { collection: "posts", site: siteB });
    } finally {
      await lock.release();
    }
    expect((await waiting).status).toBe(201);
  });

  it("refuses a draft move without waiting for the other site's lock", async () => {
    const id = await created(slug("lock-move"), { site: siteB });
    const lock = await holdLock("pages", siteA);
    try {
      const moved = await update(
        id,
        { site: siteA },
        `locale=${slugLocale}&draft=true`,
      );
      expect(moved.status, moved.message).toBe(400);
      expect(await lock.waiting()).toBe(0);
    } finally {
      await lock.release();
    }
    expect((await latest(id)).site).toBe(siteB);
  });

  it("gives up on a held lock without changing anything", async () => {
    const ids = [
      await created(slug("lock-wait-1")),
      await created(slug("lock-wait-2"), { site: siteB }),
    ];
    const lock = await holdLock("pages", siteA);
    try {
      const started = Date.now();
      const [single, many] = await Promise.all([
        create(slug("lock-timeout")),
        bulk(ids, { title: "bulk waited" }, `locale=${slugLocale}&draft=true`),
      ]);
      expect(Date.now() - started).toBeGreaterThanOrEqual(9_000);
      expect(single.status, single.message).toBe(409);
      expect(many.status).toBe(400);
      expect(await holders(slug("lock-timeout"))).toEqual([]);
      // Bulk edits roll back atomically when one document's lock times out.
      expect(many.errors.length).toBe(1);
    } finally {
      await lock.release();
    }
  });
});
