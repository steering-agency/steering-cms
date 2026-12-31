/**
 * Documents saved before languages shared a slug may hold two addresses, an
 * over-long one, or one that another document uses. No save moves an address by
 * the way; the preflight lists them.
 *
 * Such records are made here by writing past the application.
 */
import { sql } from "@payloadcms/db-postgres";
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { defaultLocaleOf } from "@/lib/locales";
import { preflight } from "@/ops/preflight";
import {
  VERSIONED,
  contentData,
  createSite,
  createUser,
  liveRows,
  publishedFields,
  query,
  send,
  versionsOf,
  type Versioned,
} from "./fixtures";
import { getTestPayload } from "./helpers";

type Slugs = { fa: string; en: string };

const OWN = /Each language has its own address/;

describe("slugs saved before languages shared one", () => {
  let payload: Payload;
  let site: number;
  let token: string;
  let slugLocale: "fa" | "en";
  let counter = 0;
  const stamp = Date.now();
  const unique = () => `l${(counter += 1)}-${stamp}`;
  const overLong = () => `${unique()}-${"a".repeat(110)}`;
  const extraByCollection = new Map<
    Versioned,
    Awaited<ReturnType<typeof publishedFields>>
  >();

  beforeAll(async () => {
    payload = await getTestPayload();
    slugLocale = defaultLocaleOf(payload.config);
    site = await createSite(payload, "legacy-slugs", "en");
    token = (await createUser(payload, "legacy-slugs", "super-admin")).token;
    for (const collection of VERSIONED) {
      extraByCollection.set(
        collection,
        await publishedFields(payload, collection, site),
      );
    }
  });

  const patch = (
    collection: Versioned,
    id: number,
    data: object,
    search = `locale=${slugLocale}`,
  ) => send("PATCH", `/api/${collection}/${id}?${search}`, { token }, data);

  /** A page, post or project published in English with Persian text saved. */
  const made = async (collection: Versioned) => {
    const value = unique();
    const created = await send(
      "POST",
      `/api/${collection}?locale=en`,
      { token },
      contentData(value, site, {
        ...(extraByCollection.get(collection) ?? {}),
        slug: value,
        _status: "published",
      }),
    );
    expect(created.status, created.message).toBe(201);
    const id = created.doc!.id;
    const persian = await patch(
      collection,
      id,
      { title: "فارسی", summary: "s", _status: "published" },
      "locale=fa",
    );
    expect(persian.status, persian.message).toBe(200);
    return id;
  };

  /** Stores slugs in the published row, the latest version, or both. */
  const plant = async (
    collection: Versioned,
    id: number,
    slugs: Partial<Slugs>,
    where: "live" | "latest" | "both" = "both",
  ) => {
    for (const [locale, slug] of Object.entries(slugs)) {
      if (where !== "latest") {
        await query(
          payload,
          sql`UPDATE ${sql.identifier(`${collection}_localized`)}
                 SET slug = ${slug}
               WHERE _parent_id = ${id} AND _locale = ${locale}`,
        );
      }
      if (where !== "live") {
        await query(
          payload,
          sql`UPDATE ${sql.identifier(`_${collection}_v_localized`)}
                 SET version_slug = ${slug}
               WHERE _locale = ${locale} AND _parent_id IN (
                 SELECT id FROM ${sql.identifier(`_${collection}_v`)}
                  WHERE parent_id = ${id} AND latest)`,
        );
      }
    }
  };

  const stored = async (
    collection: Versioned,
    id: number,
    draft: boolean,
  ): Promise<Slugs> =>
    (
      (await payload.findByID({
        collection,
        id,
        draft,
        locale: "all",
        depth: 0,
      })) as unknown as { slug: Slugs }
    ).slug;

  const addresses = async (collection: Versioned, id: number) => ({
    live: await stored(collection, id, false),
    latest: await stored(collection, id, true),
  });

  const divergent = async (collection: Versioned) => {
    const id = await made(collection);
    const slugs = { fa: unique(), en: unique() };
    await plant(collection, id, slugs);
    return { id, slugs };
  };

  for (const collection of VERSIONED) {
    describe(collection, () => {
      it("keeps both addresses through every ordinary save", async () => {
        const { id, slugs } = await divergent(collection);
        const saves: [string, object][] = [
          ["locale=fa", { title: "t1", _status: "published" }],
          ["locale=en", { title: "t2", _status: "published" }],
          ["locale=fa&draft=true", { title: "t3" }],
          ["locale=en&draft=true", { title: "t4" }],
          // The admin form sends the stored slug back.
          ["locale=fa", { slug: slugs.fa, _status: "published" }],
          ["locale=en", { slug: slugs.en, _status: "published" }],
          ["locale=all", { _status: "published" }],
          ["locale=fa", { _status: "draft" }],
          ["locale=fa", { _status: "published" }],
        ];
        for (const [search, data] of saves) {
          const answer = await patch(collection, id, data, search);
          const label = `${search} ${JSON.stringify(data)} ${answer.message}`;
          expect(answer.status, label).toBe(200);
          expect((await addresses(collection, id)).latest, label).toEqual(
            slugs,
          );
        }
        await payload.update({
          collection,
          id,
          locale: "en",
          data: { title: "local", _status: "published" } as never,
        });
        const bulk = await send(
          "PATCH",
          `/api/${collection}?where[id][equals]=${id}`,
          { token },
          { title: "bulk", _status: "published" },
        );
        expect(bulk.errors, bulk.message).toEqual([]);
        expect(await addresses(collection, id)).toEqual({
          live: slugs,
          latest: slugs,
        });
      });

      it("refuses changing one address alone, naming both", async () => {
        const { id, slugs } = await divergent(collection);
        const before = await liveRows(payload, collection, id);
        const versions = (await versionsOf(payload, collection, id)).length;
        for (const [search, slug] of [
          [`locale=${slugLocale}`, unique()],
          [`locale=${slugLocale}`, slugs[slugLocale === "fa" ? "en" : "fa"]],
          [`locale=${slugLocale}&draft=true`, unique()],
          ["locale=all", { fa: unique(), en: unique() }],
        ] as const) {
          const answer = await patch(
            collection,
            id,
            search.includes("draft=true")
              ? { slug }
              : { slug, _status: "published" },
            search,
          );
          expect(answer.status, `${search} ${answer.message}`).toBe(400);
          const messages = answer.errors.map((e) => e.message).join();
          expect(messages).toMatch(OWN);
          expect(messages).toContain(slugs.fa);
          expect(messages).toContain(slugs.en);
        }
        expect(await liveRows(payload, collection, id)).toBe(before);
        expect(await versionsOf(payload, collection, id)).toHaveLength(
          versions,
        );
      });

      it("takes one slug stated for every language", async () => {
        const { id, slugs } = await divergent(collection);
        const draft = await patch(
          collection,
          id,
          { slug: { fa: slugs.fa, en: slugs.fa }, _status: "draft" },
          "locale=all&draft=true",
        );
        // Saved as a draft it could not be published afterwards.
        expect(draft.status, draft.message).toBe(400);
        const answer = await patch(
          collection,
          id,
          { slug: { fa: slugs.fa, en: slugs.fa }, _status: "published" },
          "locale=all",
        );
        expect(answer.status, answer.message).toBe(200);
        const both = { fa: slugs.fa, en: slugs.fa };
        expect(await addresses(collection, id)).toEqual({
          live: both,
          latest: both,
        });
        const later = await patch(collection, id, {
          slug: unique(),
          _status: "published",
        });
        expect(later.status, later.message).toBe(200);
      });
    });
  }

  it("keeps an over-long or malformed slug until it is replaced", async () => {
    for (const old of [
      overLong(),
      `Old_Slug_${unique()}`,
      `نشانی-${unique()}`,
    ]) {
      const id = await made("pages");
      const both = { fa: old, en: old };
      await plant("pages", id, both);
      for (const [search, data] of [
        ["locale=fa", { title: "t", _status: "published" }],
        ["locale=en", { title: "t", _status: "published" }],
        ["locale=fa&draft=true", { title: "t" }],
        ["locale=fa", { slug: old, _status: "published" }],
      ] as const) {
        const answer = await patch("pages", id, data, search);
        expect(answer.status, `${search} ${answer.message}`).toBe(200);
      }
      expect(await addresses("pages", id)).toEqual({
        live: both,
        latest: both,
      });
      const worse = await patch("pages", id, {
        slug: overLong(),
        _status: "published",
      });
      expect(worse.status, worse.message).toBe(400);
      expect(worse.errors.map((e) => e.path)).toContain("slug");
      const next = unique();
      const fixed = await patch("pages", id, {
        slug: next,
        _status: "published",
      });
      expect(fixed.status, fixed.message).toBe(200);
      expect(await stored("pages", id, false)).toEqual({ fa: next, en: next });
    }
  });

  it("does not publish a malformed slug that was never live", async () => {
    const value = unique();
    const created = await send(
      "POST",
      "/api/pages?locale=en&draft=true",
      { token },
      contentData(value, site, { slug: value, _status: "draft" }),
    );
    expect(created.status, created.message).toBe(201);
    const id = created.doc!.id;
    const old = `Old_${unique()}`;
    await plant("pages", id, { fa: old, en: old }, "latest");

    const saved = await patch(
      "pages",
      id,
      { title: "t" },
      "locale=en&draft=true",
    );
    expect(saved.status, saved.message).toBe(200);
    const published = await patch(
      "pages",
      id,
      {
        title: "t",
        _status: "published",
      },
      "locale=en",
    );
    expect(published.status, published.message).toBe(400);
    expect(published.errors.map((e) => e.path)).toContain("slug");
  });

  it("keeps two addresses of which one is over-long", async () => {
    const id = await made("posts");
    const slugs = { fa: unique(), en: overLong() };
    await plant("posts", id, slugs);
    const saved = await patch("posts", id, {
      title: "t",
      _status: "published",
    });
    expect(saved.status, saved.message).toBe(200);
    expect(await stored("posts", id, false)).toEqual(slugs);
  });

  it("refuses to publish a draft that would move one live address", async () => {
    const id = await made("pages");
    const live = { fa: unique(), en: unique() };
    const pending = unique();
    await plant("pages", id, live, "live");
    await plant("pages", id, { fa: pending, en: pending }, "latest");

    for (const [search, data] of [
      ["locale=fa", { title: "t", _status: "published" }],
      ["locale=en", { _status: "published" }],
      ["locale=all", { _status: "published" }],
    ] as const) {
      const answer = await patch("pages", id, data, search);
      expect(answer.status, `${search} ${answer.message}`).toBe(400);
    }
    expect(await stored("pages", id, false)).toEqual(live);
    // The draft itself can still be edited.
    const draft = await patch(
      "pages",
      id,
      { title: "t" },
      "locale=fa&draft=true",
    );
    expect(draft.status, draft.message).toBe(200);
    const stated = await patch(
      "pages",
      id,
      { slug: { fa: pending, en: pending }, _status: "published" },
      "locale=all",
    );
    expect(stated.status, stated.message).toBe(200);
    expect(await stored("pages", id, false)).toEqual({
      fa: pending,
      en: pending,
    });
  });

  it("restores a version with its own addresses, live ones untouched", async () => {
    const { id, slugs } = await divergent("pages");
    const titled = await patch("pages", id, {
      title: "kept",
      _status: "published",
    });
    expect(titled.status, titled.message).toBe(200);
    const [version] = (await versionsOf(payload, "pages", id)).slice(-1);
    const next = unique();
    const unified = await patch(
      "pages",
      id,
      { slug: { fa: next, en: next }, _status: "published" },
      "locale=all",
    );
    expect(unified.status, unified.message).toBe(200);

    const restored = await send("POST", `/api/pages/versions/${version!.id}`, {
      token,
    });
    expect(restored.status, restored.message).toBe(200);
    expect(await addresses("pages", id)).toEqual({
      live: { fa: next, en: next },
      latest: slugs,
    });
    // Publishing it would bring back two addresses over the one now live.
    const published = await patch("pages", id, { _status: "published" });
    expect(published.status, published.message).toBe(400);
    expect(await stored("pages", id, false)).toEqual({ fa: next, en: next });
  });

  it("names a conflict when a shared slug is already used elsewhere", async () => {
    const first = await made("pages");
    const second = await made("pages");
    const value = unique();
    await plant("pages", first, { fa: value, en: "" });
    await plant("pages", second, { en: value, fa: unique() });
    const before = await liveRows(payload, "pages", first);

    const answer = await patch("pages", first, {
      title: "t",
      _status: "published",
    });
    expect(answer.status, answer.message).toBe(400);
    expect(answer.errors.map((e) => e.message).join()).toMatch(
      /Slug already used \(en\)/,
    );
    expect(await liveRows(payload, "pages", first)).toBe(before);
  });

  it("lists them in the preflight, which changes nothing", async () => {
    const own = await divergent("projects");
    const long = await made("projects");
    const longSlug = overLong();
    await plant("projects", long, { fa: longSlug, en: longSlug });
    const malformed = await made("projects");
    await plant("projects", malformed, {
      fa: `Old_${unique()}`,
      en: `Old_${unique()}`,
    });
    const first = await made("projects");
    const second = await made("projects");
    const shared = unique();
    await plant("projects", first, { fa: shared, en: "" });
    await plant("projects", second, { en: shared, fa: unique() });
    const rows = () =>
      Promise.all(
        [own.id, long, malformed, first, second].map((id) =>
          liveRows(payload, "projects", id),
        ),
      );
    const before = await rows();

    const { warnings } = await preflight(
      (text) => query(payload, sql.raw(text)),
      [],
    );
    const about = (id: number) =>
      warnings.filter((w) =>
        w.startsWith(`projects: site ${site}, ID ${id} has`),
      );
    expect(about(own.id).join()).toContain("more than one address");
    expect(about(own.id).join()).toContain(own.slugs.en);
    expect(about(long).join()).toContain("over 100 characters");
    expect(about(malformed).join()).toContain("not lowercase Latin");
    expect(warnings).toContain(
      `projects: site ${site}, slug "${shared}" is used by different documents: IDs ${first} (fa), ${second} (en). Give one of them another slug.`,
    );
    expect(await rows()).toEqual(before);
  });
});
