/**
 * An empty field is never filled from the other language, even for a caller who
 * asks, and a language is never published on its own.
 */
import { sql } from "@payloadcms/db-postgres";
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import {
  VERSIONED,
  contentData,
  createApiKey,
  createSite,
  createUser,
  liveRows,
  query,
  send,
  versionsOf,
  type Versioned,
} from "./fixtures";
import { getTestPayload, rest } from "./helpers";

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

  describe("a requested fallback language", () => {
    type Missing = "primary" | "secondary";
    const documents = {} as Record<Missing, number>;
    const callers: { label: string; token?: string; apiKey?: string }[] = [];

    /** The language the document has no excerpt in, and the one it has. */
    const languages = (missing: Missing) =>
      missing === "secondary"
        ? { empty: secondary, filled: primary }
        : { empty: primary, filled: secondary };

    /** Every way a REST caller can name a fallback. */
    const named = (from: string) => [
      `fallback-locale=${from}`,
      `fallbackLocale=${from}`,
      `fallback-locale[]=${from}`,
      `fallbackLocale[]=${from}`,
    ];

    beforeAll(async () => {
      for (const missing of ["primary", "secondary"] as const) {
        const { empty, filled } = languages(missing);
        const value = name();
        const created = await send(
          "POST",
          `/api/posts?locale=${filled}`,
          { token },
          contentData(value, site, {
            slug: value,
            excerpt: "other-language-only",
            _status: "published",
          }),
        );
        expect(created.status, created.message).toBe(201);
        documents[missing] = created.doc!.id;
        const titled = await send(
          "PATCH",
          `/api/posts/${documents[missing]}?locale=${empty}`,
          { token },
          { title: "titled", _status: "published" },
        );
        expect(titled.status, titled.message).toBe(200);
      }
      callers.push({ label: "super-admin", token });
      for (const role of ["site-admin", "site-editor"] as const) {
        const user = await createUser(payload, `fallback-${role}`, role, [
          site,
        ]);
        callers.push({ label: role, token: user.token });
      }
      callers.push({
        label: "api-token",
        apiKey: await createApiKey(payload, site),
      });
    });

    for (const missing of ["primary", "secondary"] as const) {
      it(`fills nothing when the ${missing} language has no value`, async () => {
        const { empty, filled } = languages(missing);
        const id = documents[missing];
        for (const caller of callers) {
          for (const fallback of named(filled)) {
            const search = `locale=${empty}&${fallback}`;
            const label = `${caller.label} ${search}`;
            const one = await send("GET", `/api/posts/${id}?${search}`, caller);
            expect(one.status, label).toBe(200);
            expect(one.body.excerpt ?? null, label).toBeNull();
            const list = await send(
              "GET",
              `/api/posts?where[id][equals]=${id}&${search}`,
              caller,
            );
            expect(list.body.docs, label).toHaveLength(1);
            expect(JSON.stringify(list.body), label).not.toContain(
              "other-language-only",
            );
          }
          const all = await send(
            "GET",
            `/api/posts/${id}?locale=all&fallback-locale=${filled}`,
            caller,
          );
          expect(
            (all.body.excerpt as Record<string, unknown>)[empty] ?? null,
            caller.label,
          ).toBeNull();
        }
      });

      it(`fills nothing in versions and write answers (${missing} empty)`, async () => {
        const { empty, filled } = languages(missing);
        const id = documents[missing];
        const search = `locale=${empty}&fallback-locale=${filled}`;
        const versions = await send(
          "GET",
          `/api/posts/versions?where[parent][equals]=${id}&${search}`,
          { token },
        );
        const [version] = versions.body.docs as {
          id: number;
          version: Record<string, unknown>;
        }[];
        expect(version!.version.excerpt ?? null).toBeNull();
        const one = await send(
          "GET",
          `/api/posts/versions/${version!.id}?${search}`,
          { token },
        );
        expect(
          (one.body.version as Record<string, unknown>).excerpt ?? null,
        ).toBeNull();
        const restored = await send(
          "POST",
          `/api/posts/versions/${version!.id}?${search}`,
          { token },
        );
        expect(restored.status, restored.message).toBe(200);
        expect(restored.body.excerpt ?? null).toBeNull();
        // Named in the address, and in the body of the write.
        for (const [path, body] of [
          [search, {}],
          [`locale=${empty}`, { "fallback-locale": filled }],
          [`locale=${empty}`, { fallbackLocale: filled }],
        ] as const) {
          const answer = await send(
            "PATCH",
            `/api/posts/${id}?${path}`,
            { token },
            { ...body, title: "titled", _status: "published" },
          );
          expect(answer.status, answer.message).toBe(200);
          expect(answer.doc!.excerpt ?? null, JSON.stringify(body)).toBeNull();
        }
      });

      it(`ignores it in a GET sent as a POST (${missing} empty)`, async () => {
        const { empty, filled } = languages(missing);
        for (const caller of callers) {
          const response = await rest(`/api/posts/${documents[missing]}`, {
            ...caller,
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              "X-Payload-HTTP-Method-Override": "GET",
            },
            body: `locale=${empty}&fallback-locale=${filled}`,
          });
          expect(response.status, caller.label).toBe(200);
          const doc = (await response.json()) as { excerpt?: unknown };
          expect(doc.excerpt ?? null, caller.label).toBeNull();
        }
      });

      it(`ignores it through the Local API (${missing} empty)`, async () => {
        const { empty, filled } = languages(missing);
        const options = {
          collection: "posts",
          locale: empty,
          fallbackLocale: filled,
        } as const;
        const one = await payload.findByID({
          ...options,
          id: documents[missing],
        });
        expect(one.excerpt ?? null).toBeNull();
        const list = await payload.find({
          ...options,
          where: { id: { equals: documents[missing] } },
        });
        expect(list.docs[0]!.excerpt ?? null).toBeNull();
      });

      it(`ignores it for versions through the Local API (${missing} empty)`, async () => {
        const { empty, filled } = languages(missing);
        const id = documents[missing];
        const where = { parent: { equals: id } };
        const stored = await payload.findVersions({
          collection: "posts",
          where,
          locale: "all",
          limit: 0,
        });
        // The other language has a value, so there is something to fill from.
        expect(JSON.stringify(stored.docs[0])).toContain("other-language-only");
        for (const fallbackLocale of [filled, [filled]] as const) {
          const options = {
            collection: "posts",
            locale: empty,
            fallbackLocale: fallbackLocale as never,
          } as const;
          const list = await payload.findVersions({ ...options, where });
          expect(list.docs.length).toBeGreaterThan(0);
          for (const { id: versionId, version } of list.docs) {
            expect(version.excerpt ?? null).toBeNull();
            const one = await payload.findVersionByID({
              ...options,
              id: String(versionId),
            });
            expect(one.version.excerpt ?? null).toBeNull();
            expect(one.version.title).toBe(version.title);
          }
        }
        // With access checks, as for a signed-in caller.
        const user = await payload.findByID({
          collection: "users",
          id: (await payload.find({ collection: "users", limit: 1 })).docs[0]!
            .id,
        });
        const checked = await payload.findVersionByID({
          collection: "posts",
          id: String(stored.docs[0]!.id),
          locale: empty,
          fallbackLocale: filled,
          overrideAccess: false,
          user: { ...user, role: "super-admin", collection: "users" },
        });
        expect(checked.version.excerpt ?? null).toBeNull();
      });

      it(`ignores it for a localized field in a group (${missing} empty)`, async () => {
        const { empty, filled } = languages(missing);
        const value = name();
        const page = await payload.create({
          collection: "pages",
          locale: filled,
          data: {
            title: value,
            slug: value,
            site,
            seo: { metaTitle: "other-language-only" },
            _status: "published",
          },
        });
        const answer = await payload.update({
          collection: "pages",
          id: page.id,
          locale: empty,
          fallbackLocale: filled,
          data: { title: "titled", _status: "published" },
        });
        expect(answer.seo?.metaTitle ?? null).toBeNull();
        const { docs } = await payload.findVersions({
          collection: "pages",
          where: { parent: { equals: page.id } },
        });
        const version = await payload.findVersionByID({
          collection: "pages",
          id: String(docs[0]!.id),
          locale: empty,
          fallbackLocale: filled,
        });
        expect(version.version.seo?.metaTitle ?? null).toBeNull();
        // Its own language, and all of them, are still read.
        for (const locale of [filled, "all"] as const) {
          const own = await payload.findByID({
            collection: "pages",
            id: page.id,
            locale,
          });
          expect(JSON.stringify(own.seo)).toContain("other-language-only");
        }
      });
    }

    it("fills nothing in a linked document", async () => {
      const value = name();
      const target = await published("pages");
      const source = await send(
        "POST",
        `/api/pages?locale=${secondary}`,
        { token },
        contentData(value, site, {
          slug: value,
          _status: "published",
          content: {
            root: {
              type: "root",
              version: 1,
              children: [
                {
                  type: "link",
                  version: 3,
                  fields: {
                    linkType: "internal",
                    doc: { relationTo: "pages", value: target },
                  },
                  children: [],
                },
              ],
            },
          },
        }),
      );
      expect(source.status, source.message).toBe(201);
      for (const caller of callers) {
        const read = await send(
          "GET",
          `/api/pages/${source.doc!.id}?locale=${secondary}&fallback-locale=${primary}&depth=2`,
          caller,
        );
        expect(read.status, read.message).toBe(200);
        const linked = JSON.stringify(read.body.content);
        expect(linked, caller.label).toContain('"slug"');
        expect(linked, caller.label).not.toContain('"title":"lang-');
      }
    });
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
