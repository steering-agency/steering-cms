import { randomUUID } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { CollectionSlug, Payload } from "payload";
import { beforeAll, describe, expect, it } from "vitest";
import { approvalsOf, fingerprint } from "@/content/approvals";
import {
  createApiKey,
  createUser,
  png,
  publishedFields,
  query,
  send,
} from "./fixtures";
import { getTestPayload } from "./helpers";

type Fields = Record<string, unknown>;

describe("publication across content shapes", () => {
  let payload: Payload;
  let site: number;
  let admin: { id: number; token: string };
  let website: { apiKey: string };
  const prefix = `variants-${randomUUID().slice(0, 8)}`;
  const object = (value: unknown) => value as Fields;
  const blockRows = (value: unknown) => value as Fields[];

  const stored = async (collection: CollectionSlug, id: number) =>
    object(
      await payload.db.findOne({
        collection,
        where: { id: { equals: id } },
        locale: "all",
      }),
    );

  const history = async (collection: CollectionSlug, id: number) =>
    (
      await payload.db.findVersions({
        collection,
        where: { parent: { equals: id } },
        locale: "all",
        pagination: false,
        sort: "id",
      })
    ).docs;

  function expectApproval(
    collection: CollectionSlug,
    doc: Fields,
    locale: "en" | "fa",
  ) {
    expect(approvalsOf(doc)[locale]).toMatchObject({
      approvedBy: admin.id,
      fingerprint: fingerprint(payload, collection, doc, locale),
    });
  }

  async function approve(collection: CollectionSlug, id: number) {
    const path = `/api/${collection}/${id}`;
    const main = await stored(collection, id);
    const versions = await history(collection, id);
    const reviewed = await send(
      "GET",
      `${path}/language-state?locale=fa`,
      admin,
    );
    expect(reviewed.body.complete, JSON.stringify(reviewed.body.missing)).toBe(
      true,
    );
    const approved = await send("POST", `${path}/approve-language`, admin, {
      locale: "fa",
      fingerprint: reviewed.body.fingerprint,
    });
    expect(approved.status, approved.message).toBe(200);
    const after = await history(collection, id);
    const saved = after.at(-1)!;
    expect(await stored(collection, id)).toEqual(main);
    expect(after).toEqual([
      ...versions.slice(0, -1),
      {
        ...versions.at(-1),
        version: {
          ...versions.at(-1)!.version,
          approvals: approvalsOf(saved.version),
        },
      },
    ]);
    expectApproval(collection, { ...saved.version, id }, "fa");
  }

  beforeAll(async () => {
    payload = await getTestPayload();
    const pilot = await payload.create({
      collection: "sites",
      data: {
        name: prefix,
        slug: prefix,
        defaultLocale: "en",
        locales: ["en", "fa"],
      },
    });
    site = pilot.id;
    admin = await createUser(payload, prefix, "site-admin", [site]);
    website = { apiKey: await createApiKey(payload, site) };
  });

  it("keeps approval attached to the same block and nested row IDs when moved", async () => {
    const image = await payload.create({
      collection: "media",
      locale: "en",
      data: { site, alt: "Published image" },
      file: {
        name: `${prefix}.png`,
        data: png,
        size: png.length,
        mimetype: "image/png",
      },
    });
    const imageTranslation = await send(
      "PATCH",
      `/api/media/${image.id}?locale=fa`,
      admin,
      {
        alt: "تصویر منتشرشده",
        languages: ["en", "fa"],
        confirmLanguages: ["fa"],
      },
    );
    expect(imageTranslation.status, imageTranslation.message).toBe(200);
    const text = (title: string) => ({
      blockType: "mediaText",
      textParts: [{ heading: title }],
      imageSide: "start",
    });
    const draft = await send("POST", "/api/pages?locale=en&draft=true", admin, {
      site,
      title: "About",
      slug: `${prefix}-about`,
      template: "about",
      _status: "draft",
    });
    expect(draft.status, draft.message).toBe(201);
    const path = `/api/pages/${draft.doc!.id}`;
    const incomplete = await send("PATCH", `${path}?locale=en`, admin, {
      _status: "published",
    });
    expect(incomplete.status).toBe(400);
    const en = await send("PATCH", `${path}?locale=en`, admin, {
      _status: "published",
      blocks: [
        { blockType: "hero", title: "About", image: image.id },
        text("First"),
        text("Second"),
        {
          blockType: "timeline",
          heading: "History",
          years: [2020],
          entries: [{ title: "First year" }],
        },
        text("Third"),
      ],
    });
    expect(en.status, en.message).toBe(200);
    const originals = blockRows(en.doc!.blocks);
    const enMain = (await stored("pages", draft.doc!.id))!;
    expect(blockRows(enMain.blocks).map(({ id }) => id)).toEqual(
      originals.map(({ id }) => id),
    );
    expectApproval("pages", enMain, "en");
    const fa = originals.map((block, index) => {
      if (block.blockType === "hero") return { ...block, title: "درباره" };
      if (block.blockType === "timeline") {
        return {
          ...block,
          heading: "تاریخ",
          entries: blockRows(block.entries).map((entry) => ({
            ...entry,
            title: "آغاز",
          })),
        };
      }
      return {
        ...block,
        textParts: blockRows(block.textParts).map((part) => ({
          ...part,
          heading: `ترجمه ${index}`,
        })),
      };
    });
    const translated = await send(
      "PATCH",
      `${path}?locale=fa&draft=true`,
      admin,
      {
        title: "درباره",
        blocks: fa,
        _status: "draft",
      },
    );
    expect(translated.status, translated.message).toBe(200);
    await approve("pages", draft.doc!.id);
    const published = await send("PATCH", `${path}?locale=en`, admin, {
      languages: ["en", "fa"],
      _status: "published",
      blocks: [
        originals[0],
        originals[2],
        originals[1],
        originals[3],
        originals[4],
      ],
    });
    expect(published.status, published.message).toBe(200);
    const main = (await stored("pages", draft.doc!.id))!;
    const version = (await history("pages", draft.doc!.id)).at(-1)!.version;
    expect(version.blocks).toEqual(main.blocks);
    expectApproval("pages", main, "en");
    expectApproval("pages", main, "fa");
    const localized = await send("GET", `${path}?locale=all&depth=0`, website);
    expect(localized.status).toBe(200);
    const blocks = blockRows(localized.body.blocks);
    expect(blocks, JSON.stringify(localized.body)).toHaveLength(5);
    expect(blocks[1]!.id).toBe(originals[2]!.id);
    expect(blockRows(blocks[1]!.textParts)[0]).toMatchObject({
      id: object(blockRows(originals[2]!.textParts)[0]).id,
      heading: { en: "Second", fa: "ترجمه 2" },
    });
    expect(blockRows(blocks[2]!.textParts)[0]).toMatchObject({
      id: object(blockRows(originals[1]!.textParts)[0]).id,
      heading: { en: "First", fa: "ترجمه 1" },
    });
  });

  it.each([
    [
      "navigation",
      "items",
      { items: [{}] },
      {
        items: [
          {
            label: "Catalog",
            type: "external",
            url: "https://example.test/catalog",
          },
        ],
      },
      (rows: Fields[]) => ({
        items: rows.map((row) => ({ ...row, label: "فهرست" })),
      }),
    ],
    [
      "footer",
      "columns",
      { columns: [{ links: [{}] }] },
      {
        columns: [
          {
            links: [
              {
                label: "Contact",
                type: "external",
                url: "https://example.test/contact",
              },
            ],
          },
        ],
      },
      (rows: Fields[]) => ({
        columns: rows.map((row) => ({
          ...row,
          title: "پاورقی",
          links: (row.links as Fields[]).map((link) => ({
            ...link,
            label: "تماس",
          })),
        })),
      }),
    ],
    [
      "site-settings",
      "social",
      { social: [{}] },
      {
        social: [{ platform: "behance", url: "https://example.test/design" }],
        contacts: [
          {
            kind: "email",
            label: "Email",
            value: "test@example.test",
            url: "mailto:test@example.test",
          },
        ],
      },
      (_rows: Fields[], doc: Fields) => ({
        siteTitle: "تنظیمات",
        contacts: (doc.contacts as Fields[]).map((row) => ({
          ...row,
          label: "ایمیل",
        })),
      }),
    ],
  ] as const)(
    "keeps incomplete %s drafts private and publishes a complete record",
    async (collection, field, bad, good, translation) => {
      const path = `/api/${collection}`;
      const draft = await send("POST", `${path}?locale=en&draft=true`, admin, {
        site,
        _status: "draft",
        ...bad,
      });
      expect(draft.status, draft.message).toBe(201);
      const publicList = await send(
        "GET",
        `${path}?locale=en&draft=true`,
        website,
      );
      expect(publicList.body.docs).toEqual([]);
      const denied = await send(
        "PATCH",
        `${path}/${draft.doc!.id}?locale=en`,
        admin,
        {
          _status: "published",
        },
      );
      expect(denied.status).toBe(400);
      const published = await send(
        "PATCH",
        `${path}/${draft.doc!.id}?locale=en&depth=0`,
        admin,
        {
          ...good,
          _status: "published",
        },
      );
      expect(published.status, published.message).toBe(200);
      expect(published.doc!.updatedBy).toBe(admin.id);
      const id = draft.doc!.id;
      const main = (await stored(collection, id))!;
      const entries = blockRows(main[field]);
      expect(entries).toHaveLength(1);
      expect(entries[0]!.id).toBe(blockRows(published.doc![field])[0]!.id);
      expectApproval(collection, main, "en");

      const visible = await send(
        "GET",
        `${path}/${draft.doc!.id}?locale=all`,
        website,
      );
      expect(visible.status).toBe(200);
      expect(visible.body).toMatchObject({
        languages: ["en"],
        _status: "published",
      });
      expect(visible.body).not.toHaveProperty("approvals");
      expect(visible.body).not.toHaveProperty("updatedBy");
      const draftFa = await send(
        "PATCH",
        `${path}/${id}?locale=fa&draft=true&depth=0`,
        admin,
        {
          _status: "draft",
          ...translation(blockRows(published.doc![field]), published.doc!),
        },
      );
      expect(draftFa.status, draftFa.message).toBe(200);
      await approve(collection, id);
      const bilingual = await send(
        "PATCH",
        `${path}/${id}?locale=en&depth=0`,
        admin,
        {
          _status: "published",
          languages: ["en", "fa"],
        },
      );
      expect(bilingual.status, bilingual.message).toBe(200);
      const final = (await stored(collection, id))!;
      expect(blockRows(final[field]).map(({ id }) => id)).toEqual(
        entries.map(({ id }) => id),
      );
      expectApproval(collection, final, "en");
      expectApproval(collection, final, "fa");
      const latest = (await history(collection, id)).at(-1)!.version;
      expect(latest[field]).toEqual(final[field]);
      if (collection === "site-settings") {
        expect(final.contacts).toEqual([
          {
            ...object(blockRows(main.contacts)[0]),
            label: { en: "Email", fa: "ایمیل" },
          },
        ]);
        expect(latest.contacts).toEqual(final.contacts);
      }
      const publicFinal = await send(
        "GET",
        `${path}/${id}?locale=all&depth=0`,
        website,
      );
      expect(publicFinal.body).toMatchObject({
        languages: ["en", "fa"],
        [field]: final[field],
      });
      const versions = await history(collection, id);
      const original = versions.find(
        ({ version }) => version._status === "published",
      )!;
      const restored = await send(
        "POST",
        `${path}/versions/${original.id}?draft=false&locale=all`,
        admin,
      );
      expect(restored.status, restored.message).toBe(200);
      expect(await stored(collection, id)).toEqual(final);
      const restoredVersion = (await history(collection, id)).at(-1)!.version;
      expect(restoredVersion).toMatchObject({
        _status: "draft",
        [field]: original.version[field],
      });
      expect(approvalsOf(restoredVersion)).toEqual({});
      const duplicate = await send(
        "POST",
        `${path}?locale=en&draft=true`,
        admin,
        {
          site,
          _status: "draft",
          ...good,
        },
      );
      expect(duplicate.status).toBe(400);
    },
  );

  it.each(["posts", "projects"] as const)(
    "preserves %s child rows and relations when confirming both languages",
    async (collection) => {
      const required = await publishedFields(payload, collection, site);
      if (required.cover) {
        const media = await send(
          "PATCH",
          `/api/media/${required.cover}?locale=fa`,
          admin,
          {
            alt: "تصویر پروژه",
            languages: ["en", "fa"],
            confirmLanguages: ["fa"],
          },
        );
        expect(media.status, media.message).toBe(200);
      }
      const structure =
        collection === "posts"
          ? {
              resources: [
                { label: "Resource", url: "https://example.test/ref" },
              ],
            }
          : {
              sections: [
                {
                  blockType: "mediaGrid",
                  layout: "single",
                  images: [{ image: required.cover }],
                },
              ],
              gallery: [required.cover],
            };
      const created = await send(
        "POST",
        `/api/${collection}?locale=en&depth=0`,
        admin,
        {
          site,
          title: "Published work",
          slug: `${prefix}-${collection}`,
          _status: "published",
          ...required,
          ...structure,
        },
      );
      expect(created.status, created.message).toBe(201);
      const id = created.doc!.id;
      const path = `/api/${collection}/${id}`;
      const main = (await stored(collection, id))!;
      const draft = await send(
        "PATCH",
        `${path}?locale=fa&draft=true&depth=0`,
        admin,
        {
          _status: "draft",
          title: "کار منتشرشده",
          ...(collection === "posts"
            ? {
                resources: blockRows(created.doc!.resources).map((row) => ({
                  ...row,
                  label: "منبع",
                })),
              }
            : { client: "استودیو نمونه" }),
        },
      );
      expect(draft.status, draft.message).toBe(200);
      await approve(collection, id);
      const published = await send(
        "PATCH",
        `${path}?locale=en&depth=0`,
        admin,
        {
          _status: "published",
          languages: ["en", "fa"],
        },
      );
      expect(published.status, published.message).toBe(200);
      const both = (await stored(collection, id))!;
      expect(both.category).toEqual(main.category);
      expectApproval(collection, both, "fa");
      const visible = await send("GET", `${path}?locale=all&depth=0`, website);
      expect(visible.body.languages).toEqual(["en", "fa"]);
      if (collection === "posts") {
        expect(both.resources).toEqual([
          {
            ...blockRows(main.resources)[0],
            label: { en: "Resource", fa: "منبع" },
          },
        ]);
        expect(visible.body.resources).toEqual(both.resources);
      } else {
        expect(blockRows(both.sections)).toHaveLength(1);
        expect(blockRows(blockRows(both.sections)[0]!.images)).toHaveLength(1);
        expect(main.gallery).toEqual([required.cover]);
        expect(both.sections).toEqual(main.sections);
        expect(both.gallery).toEqual(main.gallery);
        expect(visible.body.sections).toEqual(both.sections);
      }
    },
  );

  it("rolls back a publication when the approval write changes its stored public state", async () => {
    const created = await send("POST", "/api/pages?locale=en", admin, {
      site,
      title: "Original",
      slug: `${prefix}-guard`,
      _status: "published",
    });
    expect(created.status, created.message).toBe(201);
    const id = created.doc!.id;
    const main = await stored("pages", id);
    const versions = await history("pages", id);
    await query(
      payload,
      sql`CREATE FUNCTION test_approval_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW._status := 'draft'; RETURN NEW; END $$`,
    );
    try {
      await query(
        payload,
        sql`CREATE TRIGGER test_approval_mutation BEFORE UPDATE OF approvals ON pages
        FOR EACH ROW WHEN (OLD.approvals IS DISTINCT FROM NEW.approvals AND NEW.approvals ? 'en')
        EXECUTE FUNCTION test_approval_mutation()`,
      );
      const refused = await send("PATCH", `/api/pages/${id}?locale=en`, admin, {
        _status: "published",
        title: "Refused",
      });
      expect(refused.status, refused.message).toBe(409);
      expect(await stored("pages", id)).toEqual(main);
      expect(await history("pages", id)).toEqual(versions);
      const visible = await send("GET", `/api/pages/${id}?locale=en`, website);
      expect(visible.body).toMatchObject({
        title: "Original",
        _status: "published",
      });
    } finally {
      await query(
        payload,
        sql`DROP TRIGGER IF EXISTS test_approval_mutation ON pages`,
      );
      await query(payload, sql`DROP FUNCTION test_approval_mutation()`);
    }
  });

  it("never applies a reviewed approval to a competing draft edit", async () => {
    const created = await send("POST", "/api/pages?locale=en", admin, {
      site,
      title: "Original",
      slug: `${prefix}-race`,
      _status: "published",
    });
    expect(created.status, created.message).toBe(201);
    const id = created.doc!.id;
    const path = `/api/pages/${id}`;
    const main = await stored("pages", id);
    const edit = (title: string) =>
      send("PATCH", `${path}?locale=fa&draft=true`, admin, {
        _status: "draft",
        title,
      });
    const initial = await edit("ترجمه اولیه");
    expect(initial.status, initial.message).toBe(200);
    const reviewed = await send(
      "GET",
      `${path}/language-state?locale=fa`,
      admin,
    );
    const [approval, changed] = await Promise.all([
      send("POST", `${path}/approve-language`, admin, {
        locale: "fa",
        fingerprint: reviewed.body.fingerprint,
      }),
      edit("ترجمه بعدی"),
    ]);
    expect([200, 409]).toContain(approval.status);
    expect(changed.status, changed.message).toBe(200);
    const latest = await send("GET", `${path}/language-state?locale=fa`, admin);
    expect(latest.body).toMatchObject({ complete: true, approved: false });
    expect(latest.body.fingerprint).not.toBe(reviewed.body.fingerprint);
    const refused = await send("PATCH", `${path}?locale=en`, admin, {
      _status: "published",
      languages: ["en", "fa"],
    });
    expect(refused.status, refused.message).toBe(400);
    expect(await stored("pages", id)).toEqual(main);
  });

  it("can stage approval of stored Persian when the latest version is published", async () => {
    const created = await send("POST", "/api/pages?locale=en", admin, {
      site,
      title: "English first",
      slug: `${prefix}-stored-persian`,
      _status: "published",
    });
    expect(created.status, created.message).toBe(201);
    const id = created.doc!.id;
    const path = `/api/pages/${id}`;
    const persian = await send("PATCH", `${path}?locale=fa`, admin, {
      title: "ترجمه ذخیره شده",
      _status: "published",
      languages: ["en"],
    });
    expect(persian.status, persian.message).toBe(200);
    const main = await stored("pages", id);
    const versions = await history("pages", id);
    const review = await send("GET", `${path}/language-state?locale=fa`, admin);
    expect(review.body).toMatchObject({ complete: true, approved: false });
    const approval = await send("POST", `${path}/approve-language`, admin, {
      locale: "fa",
      fingerprint: review.body.fingerprint,
    });
    expect(approval.status, approval.message).toBe(200);
    expect(await stored("pages", id)).toEqual(main);
    const after = await history("pages", id);
    expect(after).toHaveLength(versions.length + 1);
    expect(after.slice(0, -1).map(({ version }) => version)).toEqual(
      versions.map(({ version }) => version),
    );
    expect(after.at(-1)?.version).toMatchObject({
      _status: "draft",
      title: main.title,
    });
    expectApproval("pages", { ...after.at(-1)!.version, id }, "fa");
    const visible = await send("GET", `${path}?locale=all`, website);
    expect(visible.body).toMatchObject({
      languages: ["en"],
      title: { en: "English first", fa: null },
    });
  });
});
