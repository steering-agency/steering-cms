/**
 * An empty field is never filled from the other language, and a language is
 * never published on its own.
 */
import { sql } from "@payloadcms/db-postgres";
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import {
  VERSIONED,
  contentData,
  createSite,
  createUser,
  liveRows,
  query,
  send,
  versionsOf,
  type Versioned,
} from "./fixtures";
import { getTestPayload } from "./helpers";

/** One optional text field of each collection, and its column. */
const optional = {
  pages: {
    column: "seo_meta_title",
    data: (value: string) => ({ seo: { metaTitle: value } }),
    read: (doc: Record<string, unknown>) =>
      (doc.seo as { metaTitle?: string | null } | undefined)?.metaTitle,
  },
  posts: {
    column: "excerpt",
    data: (value: string) => ({ excerpt: value }),
    read: (doc: Record<string, unknown>) => doc.excerpt,
  },
  projects: {
    column: "location",
    data: (value: string) => ({ location: value }),
    read: (doc: Record<string, unknown>) => doc.location,
  },
} as const;

describe("languages", () => {
  let payload: Payload;
  let site: number;
  let token: string;
  let primary: "fa" | "en";
  let secondary: "fa" | "en";
  let counter = 0;
  const name = () => `lang-${(counter += 1)}-${Date.now()}`;

  beforeAll(async () => {
    payload = await getTestPayload();
    primary = (payload.config.localization as { defaultLocale: "fa" | "en" })
      .defaultLocale;
    secondary = primary === "fa" ? "en" : "fa";
    site = await createSite(payload, "languages");
    token = (await createUser(payload, "languages", "super-admin")).token;
  });

  const published = async (collection: Versioned, extra: object = {}) => {
    const value = name();
    const answer = await send(
      "POST",
      `/api/${collection}?locale=${primary}`,
      { token },
      contentData(value, site, {
        slug: value,
        _status: "published",
        ...extra,
      }),
    );
    expect(answer.status, answer.message).toBe(201);
    return answer.doc!.id;
  };

  it("has the fallback switched off", () => {
    expect(
      (payload.config.localization as { fallback: boolean }).fallback,
    ).toBe(false);
  });

  for (const collection of VERSIONED) {
    it(`leaves an empty field empty when ${collection} publish in the other language`, async () => {
      const field = optional[collection];
      const id = await published(collection, field.data("only-primary"));

      const answer = await send(
        "PATCH",
        `/api/${collection}/${id}?locale=${secondary}`,
        { token },
        { title: "Second", summary: "s", _status: "published" },
      );
      expect(answer.status, answer.message).toBe(200);
      expect(field.read(answer.doc!) ?? null).toBeNull();

      // Stored, and read back without asking for any fallback.
      const [row] = await query(
        payload,
        sql`SELECT ${sql.identifier(field.column)} AS value
              FROM ${sql.identifier(`${collection}_localized`)}
             WHERE _parent_id = ${id} AND _locale = ${secondary}`,
      );
      expect(row!.value).toBeNull();
      for (const read of [
        await send("GET", `/api/${collection}/${id}?locale=${secondary}`, {
          token,
        }),
        await send(
          "GET",
          `/api/${collection}/${id}?locale=${secondary}&draft=true`,
          { token },
        ),
      ]) {
        expect(field.read(read.body) ?? null).toBeNull();
      }
      const local = await payload.findByID({
        collection,
        id,
        locale: secondary,
      });
      expect(
        field.read(local as unknown as Record<string, unknown>) ?? null,
      ).toBeNull();
    });
  }

  it("fills a field only for a caller who names a fallback", async () => {
    const id = await published("posts", { excerpt: "only-primary" });
    const asked = await send(
      "GET",
      `/api/posts/${id}?locale=${secondary}&fallback-locale=${primary}`,
      { token },
    );
    expect(asked.body.excerpt).toBe("only-primary");
    const plain = await send("GET", `/api/posts/${id}?locale=${secondary}`, {
      token,
    });
    expect(plain.body.excerpt ?? null).toBeNull();
  });

  describe("a REST request that names no language of the CMS", () => {
    for (const search of ["", "locale=de", "locale="]) {
      it(`is in the default language (${search || "no parameter"})`, async () => {
        const value = name();
        const created = await send(
          "POST",
          `/api/pages?${search}`,
          { token },
          contentData(value, site, { _status: "published" }),
        );
        expect(created.status, created.message).toBe(201);
        const id = created.doc!.id;
        const updated = await send(
          "PATCH",
          `/api/pages/${id}?${search}`,
          { token },
          { title: `${value} again`, _status: "published" },
        );
        expect(updated.status, updated.message).toBe(200);
        const read = await send("GET", `/api/pages/${id}?${search}`, { token });
        expect(read.body).toMatchObject({
          title: `${value} again`,
          slug: value,
        });
        const english = await send("GET", `/api/pages/${id}?locale=en`, {
          token,
        });
        expect(english.body.title ?? null).toBeNull();
        expect(english.body.slug).toBe(value);

        // Version reads and restores take the language early.
        const versions = await send(
          "GET",
          `/api/pages/versions?where[parent][equals]=${id}&${search}`,
          { token },
        );
        const [version] = versions.body.docs as { id: number }[];
        const one = await send(
          "GET",
          `/api/pages/versions/${version!.id}?${search}`,
          { token },
        );
        expect(one.body).toMatchObject({
          version: { title: `${value} again` },
        });
        const restored = await send(
          "POST",
          `/api/pages/versions/${version!.id}?${search}`,
          { token },
        );
        expect(restored.body.title).toBe(`${value} again`);
      });
    }
  });

  describe("single-language publishing", () => {
    const REFUSED = /Publishing a single language is not supported/;
    const query_ = () => `publishSpecificLocale=${secondary}`;

    it("is refused through REST: create, update and bulk update", async () => {
      const id = await published("pages");
      const before = await liveRows(payload, "pages", id);
      const versions = (await versionsOf(payload, "pages", id)).length;
      const value = name();

      const created = await send(
        "POST",
        `/api/pages?locale=${secondary}&${query_()}`,
        { token },
        contentData(value, site, { slug: value, _status: "published" }),
      );
      const updated = await send(
        "PATCH",
        `/api/pages/${id}?${query_()}`,
        { token },
        { title: "changed", _status: "published" },
      );
      const bulk = await send(
        "PATCH",
        `/api/pages?${query_()}&where[id][equals]=${id}`,
        { token },
        { title: "changed", _status: "published" },
      );
      for (const answer of [created, updated, bulk]) {
        expect(answer.status, answer.message).toBe(400);
        expect(answer.message).toMatch(REFUSED);
      }
      expect(await liveRows(payload, "pages", id)).toBe(before);
      expect(await versionsOf(payload, "pages", id)).toHaveLength(versions);
      const made = await payload.count({
        collection: "pages",
        where: { slug: { equals: value } },
      });
      expect(made.totalDocs).toBe(0);
    });

    it("is refused through the Local API", async () => {
      const id = await published("pages");
      const before = await liveRows(payload, "pages", id);
      // `payload.create` does not pass the option on, so only updates matter.
      await expect(
        payload.update({
          collection: "pages",
          id,
          data: { title: "changed", _status: "published" },
          publishSpecificLocale: secondary,
        }),
      ).rejects.toThrow(REFUSED);
      await expect(
        payload.update({
          collection: "pages",
          where: { id: { equals: id } },
          data: { title: "changed", _status: "published" },
          publishSpecificLocale: secondary,
        }),
      ).rejects.toThrow(REFUSED);
      expect(await liveRows(payload, "pages", id)).toBe(before);
    });
  });
});
