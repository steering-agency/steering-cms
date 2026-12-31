/** One Latin slug per document, the same in every language, never empty. */
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { defaultLocaleOf } from "@/lib/locales";
import {
  VERSIONED,
  contentData,
  createSite,
  createUser,
  publishedFields,
  send,
  type Versioned,
} from "./fixtures";
import { getTestPayload } from "./helpers";

type Slugs = { fa?: string; en?: string };

describe("slugs", () => {
  let payload: Payload;
  let site: number;
  let token: string;
  let primary: "fa" | "en";
  let other: "fa" | "en";
  let counter = 0;
  const stamp = Date.now();
  const unique = () => `s${(counter += 1)}-${stamp}`;
  const NEEDED = /no Latin letters/;
  const extraByCollection = new Map<
    Versioned,
    Awaited<ReturnType<typeof publishedFields>>
  >();

  beforeAll(async () => {
    payload = await getTestPayload();
    primary = defaultLocaleOf(payload.config);
    other = primary === "fa" ? "en" : "fa";
    site = await createSite(payload, "slugs", "en");
    token = (await createUser(payload, "slugs", "super-admin")).token;
    for (const collection of VERSIONED) {
      extraByCollection.set(
        collection,
        await publishedFields(payload, collection, site),
      );
    }
  });

  const fields = (collection: Versioned) =>
    extraByCollection.get(collection) ?? {};

  const create = (collection: Versioned, data: object, query = "locale=en") =>
    send("POST", `/api/${collection}?${query}`, { token }, data);

  const patch = (
    collection: Versioned,
    id: number,
    data: object,
    query = `locale=${primary}`,
  ) => send("PATCH", `/api/${collection}/${id}?${query}`, { token }, data);

  /** The stored slugs, live or in the latest version. */
  const slugs = async (collection: Versioned, id: number, draft = true) =>
    (
      (await payload.findByID({
        collection,
        id,
        draft,
        locale: "all",
        depth: 0,
      })) as unknown as { slug: Slugs }
    ).slug;

  const made = async (collection: Versioned, data: object, query?: string) => {
    const answer = await create(
      collection,
      { ...fields(collection), ...data },
      query,
    );
    expect(answer.status, `${answer.message} ${JSON.stringify(data)}`).toBe(
      201,
    );
    return answer.doc!.id;
  };

  for (const collection of VERSIONED) {
    it(`gives both languages the typed slug of a Persian title (${collection})`, async () => {
      const value = unique();
      const id = await made(
        collection,
        contentData("عنوان فارسی", site, {
          slug: value,
          _status: "published",
        }),
      );
      expect(await slugs(collection, id, false)).toEqual({
        fa: value,
        en: value,
      });
    });

    it(`asks for a slug when the title has no Latin letters (${collection})`, async () => {
      const count = () =>
        payload.count({ collection, where: { site: { equals: site } } });
      const before = (await count()).totalDocs;
      for (const title of ["عنوان فارسی", "گزارش سال 2024", "۱۴۰۵", "!!!"]) {
        for (const draft of [false, true]) {
          const answer = await create(
            collection,
            contentData(title, site, {
              ...fields(collection),
              _status: draft ? "draft" : "published",
            }),
            `locale=en&draft=${draft}`,
          );
          expect(answer.status, `${title} draft=${draft}`).toBe(400);
          expect(answer.errors.map((e) => e.path)).toContain("slug");
          if (draft) {
            expect(answer.errors.map((e) => e.message).join()).toMatch(NEEDED);
          }
        }
        await expect(
          payload.create({
            collection,
            locale: "en",
            data: contentData(title, site) as never,
            draft: true,
          }),
        ).rejects.toThrow(/slug/i);
      }
      expect((await count()).totalDocs).toBe(before);
    });
  }

  it("keeps the slug through saves in the other language", async () => {
    const value = unique();
    const id = await made(
      "pages",
      {
        title: { fa: value, en: value },
        slug: { fa: value, en: value },
        site,
        _status: "published",
      },
      "locale=all",
    );
    expect(await slugs("pages", id)).toEqual({ fa: value, en: value });

    for (const [query, data] of [
      [
        `locale=${other}&draft=true`,
        { title: "Draft title", slug: "own-slug" },
      ],
      [
        `locale=${other}`,
        { title: "Other", slug: "own", _status: "published" },
      ],
      [`locale=${other}`, { title: "Other", slug: "", _status: "published" }],
      [`locale=${other}`, { title: "Other", _status: "published" }],
    ] as const) {
      const answer = await patch("pages", id, data, query);
      expect(answer.status, answer.message).toBe(200);
      expect(answer.doc!.slug).toBe(value);
      expect(await slugs("pages", id)).toEqual({ fa: value, en: value });
    }
    await payload.update({
      collection: "pages",
      id,
      locale: other,
      data: { slug: "local-api", _status: "published" },
    });
    expect(await slugs("pages", id, false)).toEqual({ fa: value, en: value });
  });

  it("changes both languages from the default one, draft first", async () => {
    const value = unique();
    const id = await made(
      "posts",
      {
        title: { fa: value, en: value },
        slug: { fa: value, en: value },
        site,
        _status: "published",
      },
      "locale=all",
    );
    const next = `${value}-next`;
    expect(
      (await patch("posts", id, { slug: next }, `locale=${primary}&draft=true`))
        .status,
    ).toBe(200);
    expect(await slugs("posts", id)).toEqual({ fa: next, en: next });
    expect(await slugs("posts", id, false)).toEqual({ fa: value, en: value });
    expect(
      (await patch("posts", id, { _status: "published" }, `locale=${primary}`))
        .status,
    ).toBe(200);
    expect(await slugs("posts", id, false)).toEqual({ fa: next, en: next });
  });

  it("asks for a slug when an emptied one cannot be made again", async () => {
    const value = unique();
    const id = await made(
      "pages",
      {
        title: { fa: "عنوان", en: "عنوان" },
        slug: { fa: value, en: value },
        site,
        _status: "published",
      },
      "locale=all",
    );
    for (const query of [`locale=${primary}`, `locale=${primary}&draft=true`]) {
      const answer = await patch(
        "pages",
        id,
        query.includes("draft=true")
          ? { slug: "" }
          : { slug: "", _status: "published" },
        query,
      );
      expect(answer.status, query).toBe(400);
    }
    expect(await slugs("pages", id)).toEqual({ fa: value, en: value });
  });

  it("takes the slug of a document first written in the other language", async () => {
    const value = unique();
    const id = await made(
      "pages",
      contentData(value, site, {
        _status: other === "en" ? "published" : "draft",
      }),
      other === "en" ? `locale=${other}` : `locale=${other}&draft=true`,
    );
    expect(await slugs("pages", id)).toEqual({ fa: value, en: value });
  });

  it("refuses a malformed or over-long slug, drafts included", async () => {
    for (const slug of ["Not Valid", "a--b", "-a", "a".repeat(101)]) {
      for (const draft of [false, true]) {
        const answer = await create(
          "pages",
          contentData("Title", site, {
            slug,
            _status: draft ? "draft" : "published",
          }),
          `locale=en&draft=${draft}`,
        );
        expect(answer.status, `${slug} draft=${draft}`).toBe(400);
        expect(answer.errors.map((e) => e.path)).toContain("slug");
      }
    }
  });

  it("cuts a slug made from a long title to 100 characters", async () => {
    const id = await made(
      "pages",
      contentData(`${unique()} ${"word ".repeat(30)}`, site, {
        _status: "published",
      }),
    );
    const { fa, en } = await slugs("pages", id);
    expect(fa!.length).toBeLessThanOrEqual(100);
    expect(fa).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(en).toBe(fa);
  });

  it("keeps the copy suffix of a duplicate, shared and within 100", async () => {
    const value = `${unique()}-${"x".repeat(100)}`.slice(0, 100);
    const id = await made(
      "pages",
      contentData("Long", site, { slug: value, _status: "published" }),
    );
    for (const locale of ["fa", "en"]) {
      const answer = await send(
        "POST",
        `/api/pages/${id}/duplicate?locale=${locale}&draft=true`,
        { token },
        { _status: "draft" },
      );
      expect(answer.status, answer.message).toBe(200);
      const copy = await slugs("pages", answer.doc!.id);
      expect(copy.fa).toMatch(/-copy-[0-9a-f]{4}$/);
      expect(copy.fa!.length).toBeLessThanOrEqual(100);
      expect(copy.en).toBe(copy.fa);
    }
  });

  it("uses the default language's value of a locale=all write", async () => {
    const value = unique();
    const id = await made(
      "pages",
      contentData(value, site, { _status: "published" }),
    );
    const answer = await patch(
      "pages",
      id,
      {
        // Every language has the slug, so publishing all of them needs titles.
        title: { fa: value, en: value },
        slug: { fa: `${value}-fa`, en: `${value}-en` },
        _status: "published",
      },
      "locale=all",
    );
    expect(answer.status, answer.message).toBe(200);
    expect(await slugs("pages", id, false)).toEqual({
      fa: `${value}-${primary}`,
      en: `${value}-${primary}`,
    });
  });
});
