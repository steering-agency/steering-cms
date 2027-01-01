/**
 * No unsafe link and no unapproved block is stored through any way of writing.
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
  publishedFields,
  query,
  send,
  versionsOf,
  type Versioned,
} from "./fixtures";
import { getTestPayload } from "./helpers";
import { preflight } from "@/ops/preflight";

type Node = Record<string, unknown>;

const text = (value = "text", extra: Node = {}): Node => ({
  type: "text",
  text: value,
  format: 0,
  style: "",
  mode: "normal",
  detail: 0,
  version: 1,
  ...extra,
});

const element = (type: string, children: Node[], extra: Node = {}): Node => ({
  type,
  children,
  direction: "ltr",
  format: "",
  indent: 0,
  version: 1,
  ...extra,
});

const paragraph = (...children: Node[]) => element("paragraph", children);

const link = (url: unknown, extra: Node = {}): Node =>
  element("link", [text("link")], {
    version: 3,
    fields: { linkType: "custom", url, newTab: false, ...extra },
  });

const state = (...children: Node[]) => ({
  root: element("root", children),
});

const linked = (url: unknown) => state(paragraph(link(url)));

const UNSAFE = [
  "javascript:alert(1)",
  "JavaScript:alert(1)",
  "  javascript:alert(1)",
  "java\tscript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:x",
  "//evil.example",
  "/\\evil.example",
  "\\\\evil.example",
  "/path\nnext",
  "\u0000https://example.com",
  "https://user:secret@example.com",
  "about",
  "https://",
  "",
];

const SAFE = [
  "https://example.com/a?b=1#c",
  "https://example.com/مسیر",
  "http://example.com",
  "mailto:a@example.com",
  "tel:+982100000000",
  "/about",
  "/درباره-ما",
];

/** The addresses held in a stored or returned value. */
function urls(value: unknown): unknown[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) =>
    key === "url" ? [child] : urls(child),
  );
}

describe("rich text", () => {
  let payload: Payload;
  let site: number;
  let token: string;
  let counter = 0;
  const name = () => `rt-${(counter += 1)}-${Date.now()}`;
  const extraByCollection = new Map<
    Versioned,
    Awaited<ReturnType<typeof publishedFields>>
  >();

  beforeAll(async () => {
    payload = await getTestPayload();
    site = await createSite(payload, "richtext", "en");
    token = (await createUser(payload, "richtext", "super-admin")).token;
    for (const collection of VERSIONED) {
      extraByCollection.set(
        collection,
        await publishedFields(payload, collection, site),
      );
    }
  });

  const create = (collection: Versioned, content: unknown, extra = {}) => {
    const value = name();
    return send(
      "POST",
      `/api/${collection}?locale=en`,
      { token },
      contentData(value, site, {
        ...(extraByCollection.get(collection) ?? {}),
        content,
        _status: "published",
        ...extra,
      }),
    );
  };

  const patch = (
    collection: Versioned,
    id: number,
    content: unknown,
    search = "locale=en",
  ) =>
    send(
      "PATCH",
      `/api/${collection}/${id}?${search}`,
      { token },
      { content, _status: "published" },
    );

  const made = async (collection: Versioned, content: unknown) => {
    const answer = await create(collection, content);
    expect(answer.status, answer.message).toBe(201);
    return answer.doc!.id;
  };

  const stored = async (collection: Versioned, id: number) =>
    query(
      payload,
      sql`SELECT content FROM ${sql.identifier(`${collection}_localized`)}
           WHERE _parent_id = ${id} AND _locale = 'en'`,
    );

  /** Writes past the application, as content stored before the rule would be. */
  const planted = async (collection: Versioned, id: number, url: string) => {
    const content = JSON.stringify(linked(url));
    await query(
      payload,
      sql`UPDATE ${sql.identifier(`_${collection}_v_localized`)}
             SET version_content = ${content}::jsonb
           WHERE _parent_id IN (
             SELECT id FROM ${sql.identifier(`_${collection}_v`)}
              WHERE parent_id = ${id})`,
    );
  };

  for (const collection of VERSIONED) {
    describe(collection, () => {
      it("refuses unsafe links on every way of writing", async () => {
        const id = await made(collection, linked("/safe"));
        const before = await liveRows(payload, collection, id);
        const versions = (await versionsOf(payload, collection, id)).length;
        const count = () =>
          payload.count({ collection, where: { site: { equals: site } } });
        const documents = (await count()).totalDocs;

        for (const url of UNSAFE) {
          const label = JSON.stringify(url);
          for (const answer of [
            await create(collection, linked(url)),
            await create(collection, linked(url), { _status: "draft" }),
            await patch(collection, id, linked(url)),
            await patch(collection, id, linked(url), "locale=fa"),
            await patch(collection, id, linked(url), "locale=en&draft=true"),
            await patch(
              collection,
              id,
              { fa: linked("/ok"), en: linked(url) },
              "locale=all",
            ),
          ]) {
            expect(answer.status, `${label} ${answer.message}`).toBe(400);
            expect(answer.errors.map((e) => e.path)).toContain("content");
          }
          await expect(
            payload.update({
              collection,
              id,
              locale: "en",
              data: { content: linked(url) as never, _status: "published" },
            }),
            label,
          ).rejects.toThrow(/content/i);
        }
        // An autolink, and an address outside `fields`.
        for (const node of [
          { ...link("javascript:x"), type: "autolink" },
          { ...link("/ok"), url: "javascript:x" },
          element("link", [text()], { url: "/ok" }),
        ]) {
          const answer = await patch(
            collection,
            id,
            state(paragraph(node as Node)),
          );
          expect(answer.status, answer.message).toBe(400);
        }
        expect(await liveRows(payload, collection, id)).toBe(before);
        expect(await versionsOf(payload, collection, id)).toHaveLength(
          versions,
        );
        expect((await count()).totalDocs).toBe(documents);
      });

      it("stores allowed links as they were sent, spaces trimmed", async () => {
        const id = await made(
          collection,
          state(...SAFE.map((url) => paragraph(link(`  ${url}  `)))),
        );
        const [row] = await stored(collection, id);
        expect(urls(row!.content)).toEqual(SAFE);
      });

      it("limits internal links to pages, posts and projects", async () => {
        const target = await made("pages", state(paragraph(text())));
        const internal = (relationTo: string, value: number, url?: string) =>
          state(
            paragraph(
              link(url, { linkType: "internal", doc: { relationTo, value } }),
            ),
          );
        const id = await made(
          collection,
          internal("pages", target, "javascript:alert(1)"),
        );
        const [row] = await stored(collection, id);
        expect(urls(row!.content)).toEqual([]);
        const users = await payload.find({ collection: "users", limit: 1 });
        const refused = await patch(
          collection,
          id,
          internal("users", users.docs[0]!.id),
        );
        expect(refused.status, refused.message).toBe(400);
      });

      it("refuses content that is not rich text", async () => {
        for (const content of [
          "<a href='javascript:alert(1)'>x</a>",
          { html: "x" },
          { root: element("root", [{ no: "type" }]) },
        ]) {
          const answer = await create(collection, content);
          expect(answer.status, JSON.stringify(content)).toBe(400);
        }
      });

      it("does not bring an unsafe link back by restore or duplicate", async () => {
        const id = await made(collection, linked("/safe"));
        // Both languages have a version of their own; only Persian is unsafe.
        const persian = await send(
          "PATCH",
          `/api/${collection}/${id}?locale=fa`,
          { token },
          {
            title: "persian",
            summary: "s",
            content: linked("/fa"),
            _status: "published",
          },
        );
        expect(persian.status, persian.message).toBe(200);
        await planted(collection, id, "javascript:alert(1)");
        const version = (await versionsOf(payload, collection, id))[0]!.id;
        const before = await liveRows(payload, collection, id);
        const versions = (await versionsOf(payload, collection, id)).length;

        const restored = await send(
          "POST",
          `/api/${collection}/versions/${version}`,
          { token },
        );
        expect(restored.status, restored.message).toBe(400);
        const copy = await send(
          "POST",
          `/api/${collection}/${id}/duplicate?locale=en&draft=true`,
          { token },
          { _status: "draft" },
        );
        expect(copy.status, copy.message).toBe(400);
        expect(await liveRows(payload, collection, id)).toBe(before);
        expect(await versionsOf(payload, collection, id)).toHaveLength(
          versions,
        );
      });
    });
  }

  for (const collection of ["pages", "posts"] as const) {
    it(`refuses switched-off blocks in ${collection}`, async () => {
      const id = await made(collection, state(paragraph(text())));
      const before = await liveRows(payload, collection, id);
      for (const node of [
        element("heading", [text()], { tag: "h1" }),
        element("heading", [text()], { tag: "h4" }),
        { type: "horizontalrule", version: 1 },
        { type: "upload", relationTo: "media", value: 1, version: 3 },
        { type: "relationship", relationTo: "users", value: 1, version: 2 },
        { type: "block", fields: { blockType: "x" }, version: 2 },
        element("table", []),
        element("list", [element("listitem", [text()], { value: 1 })], {
          listType: "check",
          tag: "ul",
          start: 1,
        }),
        element("quote", [element("horizontalrule", [])]),
      ]) {
        const answer = await patch(collection, id, state(node));
        expect(answer.status, JSON.stringify(node)).toBe(400);
        expect(answer.errors.map((e) => e.message).join()).toMatch(
          /Not allowed here/,
        );
      }
      expect(await liveRows(payload, collection, id)).toBe(before);
    });

    it(`removes switched-off formatting from ${collection}`, async () => {
      const everything = 1 + 2 + 4 + 8 + 16 + 32 + 64;
      const id = await made(
        collection,
        state(
          element(
            "paragraph",
            [text("a", { format: everything, style: "color: red" })],
            {
              format: "center",
              indent: 2,
              textFormat: everything,
            },
          ),
          element("heading", [text("b")], { tag: "h2", format: "right" }),
          element("heading", [text("c")], { tag: "h3" }),
          element(
            "list",
            [element("listitem", [text("d")], { value: 1, indent: 1 })],
            { listType: "number", tag: "ol", start: 1 },
          ),
          element("quote", [text("e"), { type: "linebreak", version: 1 }]),
        ),
      );
      const [row] = await stored(collection, id);
      const root = (row!.content as { root: { children: Node[] } }).root;
      const first = root.children[0]!;
      expect(first).toMatchObject({ format: "", indent: 0, textFormat: 3 });
      expect((first.children as Node[])[0]).toMatchObject({
        format: 3,
        style: "",
      });
      expect(root.children[1]).toMatchObject({ tag: "h2", format: "" });
      expect((root.children[3]!.children as Node[])[0]).toMatchObject({
        indent: 1,
      });
      expect(root.children).toHaveLength(5);
    });
  }

  it("shows another site's token no more than the id behind a link", async () => {
    const other = await createSite(payload, "richtext-other", "en");
    const hidden = await payload.create({
      collection: "pages",
      locale: "en",
      data: {
        title: "private title of another site",
        slug: name(),
        site: other,
        _status: "published",
      },
    });
    const crossSiteLink = state(
      paragraph(
        link(undefined, {
          linkType: "internal",
          doc: { relationTo: "pages", value: hidden.id },
        }),
      ),
    );
    // Publishing a cross-site internal link is refused by the server.
    const refused = await create("pages", crossSiteLink);
    expect(refused.status, refused.message).toBe(400);

    // Even if a pre-existing cross-site link is stored in the database, a
    // website token still cannot read the target document.
    const id = await made("pages", state(paragraph(text("safe"))));
    const json = JSON.stringify(crossSiteLink);
    await query(
      payload,
      sql`UPDATE pages_localized SET content = ${json}::jsonb
           WHERE _parent_id = ${id} AND _locale = 'en'`,
    );
    const apiKey = await createApiKey(payload, site);
    const read = await send("GET", `/api/pages/${id}?locale=en&depth=2`, {
      apiKey,
    });
    expect(read.status, read.message).toBe(200);
    expect(JSON.stringify(read.body)).not.toContain("private title");
  });

  it("leaves a project its wider editor", async () => {
    const id = await made(
      "projects",
      state(element("heading", [text("a", { format: 8 })], { tag: "h1" }), {
        type: "horizontalrule",
        version: 1,
      }),
    );
    const [row] = await stored("projects", id);
    expect(JSON.stringify(row!.content)).toContain("horizontalrule");
    expect(JSON.stringify(row!.content)).toContain('"tag":"h1"');
  });
});

/**
 * Content saved before the restricted editor may hold formatting it does not
 * offer. No save alters it. Made here by writing past the application.
 */
describe("rich text saved with more formatting than the editor offers", () => {
  let payload: Payload;
  let site: number;
  let token: string;
  let counter = 0;
  const name = () => `rt-old-${(counter += 1)}-${Date.now()}`;
  const extraByCollection = new Map<
    "pages" | "posts",
    Awaited<ReturnType<typeof publishedFields>>
  >();

  beforeAll(async () => {
    payload = await getTestPayload();
    site = await createSite(payload, "richtext-old", "en");
    token = (await createUser(payload, "richtext-old", "super-admin")).token;
    for (const collection of ["pages", "posts"] as const) {
      extraByCollection.set(
        collection,
        await publishedFields(payload, collection, site),
      );
    }
  });

  const BOLD = 1;
  const UNDERLINE = 8;
  const STRIKE = 4;

  const old = state(
    element(
      "paragraph",
      [text("a", { format: BOLD + UNDERLINE, style: "color: red" })],
      { format: "center", indent: 2, textFormat: UNDERLINE },
    ),
  );

  const patch = (
    collection: "pages" | "posts",
    id: number,
    data: object,
    search = "locale=fa",
  ) => send("PATCH", `/api/${collection}/${id}?${search}`, { token }, data);

  const made = async (collection: "pages" | "posts") => {
    const value = name();
    const answer = await send(
      "POST",
      `/api/${collection}?locale=en`,
      { token },
      contentData(value, site, {
        ...(extraByCollection.get(collection) ?? {}),
        content: state(paragraph(text())),
        _status: "published",
      }),
    );
    expect(answer.status, answer.message).toBe(201);
    const persian = await patch(collection, answer.doc!.id, {
      title: value,
      content: state(paragraph(text())),
      _status: "published",
    });
    expect(persian.status, persian.message).toBe(200);
    return answer.doc!.id;
  };

  /** Stores a value in one language: the live row and the latest version. */
  const plant = async (
    collection: "pages" | "posts",
    id: number,
    content: object,
  ) => {
    const json = JSON.stringify(content);
    await query(
      payload,
      sql`UPDATE ${sql.identifier(`${collection}_localized`)}
             SET content = ${json}::jsonb
           WHERE _parent_id = ${id} AND _locale = 'fa'`,
    );
    await query(
      payload,
      sql`UPDATE ${sql.identifier(`_${collection}_v_localized`)}
             SET version_content = ${json}::jsonb
           WHERE _locale = 'fa' AND _parent_id IN (
             SELECT id FROM ${sql.identifier(`_${collection}_v`)}
              WHERE parent_id = ${id} AND latest)`,
    );
  };

  const held = async (
    collection: "pages" | "posts",
    id: number,
    draft = false,
  ) =>
    (
      (await payload.findByID({
        collection,
        id,
        draft,
        locale: "fa",
        depth: 0,
      })) as unknown as { content: unknown }
    ).content;

  for (const collection of ["pages", "posts"] as const) {
    it(`keeps it in ${collection} through saves of other fields`, async () => {
      const id = await made(collection);
      await plant(collection, id, old);
      for (const [search, data] of [
        ["locale=fa", { title: "t1", _status: "published" }],
        ["locale=fa&draft=true", { title: "t2" }],
        ["locale=en", { title: "t3", _status: "published" }],
        ["locale=all", { _status: "published" }],
        // The admin form sends the stored body back.
        ["locale=fa", { content: old, _status: "published" }],
      ] as const) {
        const answer = await patch(collection, id, data, search);
        expect(answer.status, `${search} ${answer.message}`).toBe(200);
        expect(await held(collection, id, true), search).toEqual(old);
      }
      await payload.update({
        collection,
        id,
        locale: "fa",
        data: { title: "local", _status: "published" } as never,
      });
      expect(await held(collection, id)).toEqual(old);

      const [version] = (await versionsOf(payload, collection, id)).slice(-1);
      const restored = await send(
        "POST",
        `/api/${collection}/versions/${version!.id}`,
        { token },
      );
      expect(restored.status, restored.message).toBe(200);
      expect(await held(collection, id, true)).toEqual(old);
      const copy = await send(
        "POST",
        `/api/${collection}/${id}/duplicate?locale=fa&draft=true`,
        { token },
        { _status: "draft" },
      );
      expect(copy.status, copy.message).toBe(200);
      expect(await held(collection, copy.doc!.id, true)).toEqual(old);
    });
  }

  const LEGACY_LEVELS = ["h1", "h4", "h5", "h6"];
  const titled = (tag: string, value = tag) =>
    element("heading", [text(value)], { tag });
  const tags = (content: unknown) =>
    (content as { root: { children: Node[] } }).root.children
      .filter((node) => node.type === "heading")
      .map((node) => node.tag);

  for (const collection of ["pages", "posts"] as const) {
    it(`keeps the heading levels of ${collection} through other edits`, async () => {
      const id = await made(collection);
      const body = state(
        ...LEGACY_LEVELS.map((tag) => titled(tag)),
        paragraph(text()),
      );
      await plant(collection, id, body);
      const edited = state(
        ...LEGACY_LEVELS.map((tag) => titled(tag)),
        paragraph(text("edited")),
      );
      // Saved and validated as published, as a draft, and in every language.
      for (const [search, data] of [
        ["locale=fa", { title: "t1", _status: "published" }],
        ["locale=fa&draft=true", { title: "t2" }],
        ["locale=en", { title: "t3", _status: "published" }],
        ["locale=all", { _status: "published" }],
        ["locale=fa", { content: edited, _status: "published" }],
      ] as const) {
        const answer = await patch(collection, id, data, search);
        expect(answer.status, `${search} ${answer.message}`).toBe(200);
        expect(tags(await held(collection, id, true)), search).toEqual(
          LEGACY_LEVELS,
        );
      }
      expect(tags(await held(collection, id))).toEqual(LEGACY_LEVELS);
      const copy = await send(
        "POST",
        `/api/${collection}/${id}/duplicate?locale=fa&draft=true`,
        { token },
        { _status: "draft" },
      );
      expect(copy.status, copy.message).toBe(200);
      expect(tags(await held(collection, copy.doc!.id, true))).toEqual(
        LEGACY_LEVELS,
      );
    });

    it(`adds no heading of another level to ${collection}, and lets each be corrected`, async () => {
      const id = await made(collection);
      await plant(collection, id, state(titled("h4")));
      const beforeFix = (await versionsOf(payload, collection, id)).at(-1)!.id;
      const before = await liveRows(payload, collection, id);
      for (const content of [
        state(titled("h4"), titled("h4", "second")),
        state(titled("h4"), titled("h1")),
        state(titled("h5")),
      ]) {
        const answer = await patch(collection, id, {
          content,
          _status: "published",
        });
        expect(answer.status, answer.message).toBe(400);
        expect(answer.errors).toContainEqual(
          expect.objectContaining({
            path: "content",
            message: expect.stringMatching(/Change the level \d heading/),
          }),
        );
      }
      // Another language holds none.
      const english = await patch(
        collection,
        id,
        { title: "t", content: state(titled("h4")), _status: "published" },
        "locale=en",
      );
      expect(english.status, english.message).toBe(400);
      expect(await liveRows(payload, collection, id)).toBe(before);

      const fixed = await patch(collection, id, {
        content: state(titled("h2", "h4")),
        _status: "published",
      });
      expect(fixed.status, fixed.message).toBe(200);
      expect(tags(await held(collection, id))).toEqual(["h2"]);
      // Restoring the version from before brings its own heading back, as a
      // draft: the live document stays corrected.
      const restored = await send(
        "POST",
        `/api/${collection}/versions/${beforeFix}`,
        { token },
      );
      expect(restored.status, restored.message).toBe(200);
      expect(tags(await held(collection, id, true))).toEqual(["h4"]);
      expect(tags(await held(collection, id))).toEqual(["h2"]);
    });
  }

  it("lists other heading levels in the preflight, which changes nothing", async () => {
    const id = await made("posts");
    await plant("posts", id, state(titled("h1"), titled("h6"), titled("h2")));
    // A later save, so that the planted versions include an earlier one.
    for (const title of ["a", "b"]) {
      const answer = await patch("posts", id, { title, _status: "published" });
      expect(answer.status, answer.message).toBe(200);
    }
    const before = await liveRows(payload, "posts", id);
    const versions = await versionsOf(payload, "posts", id);

    const { warnings } = await preflight(
      async (statement) => query(payload, sql.raw(statement)),
      [],
    );
    const line = warnings.find(
      (warning) =>
        warning.startsWith("posts:") &&
        warning.includes(`ID ${id} has headings`),
    );
    expect(line).toContain(`site ${site}`);
    expect(line).toContain("fa published: h1 and h6");
    expect(line).toContain("fa latest version: h1 and h6");
    expect(line).toMatch(/fa earlier version \d+(, \d+)*: h1 and h6/);
    expect(line).not.toMatch(/h2 |en /);
    expect(await liveRows(payload, "posts", id)).toBe(before);
    expect(await versionsOf(payload, "posts", id)).toEqual(versions);
  });

  it("keeps it through an edit of the text, and adds no other kind", async () => {
    const id = await made("pages");
    await plant(
      "pages",
      id,
      state(paragraph(text("a", { format: UNDERLINE }))),
    );
    const answer = await patch("pages", id, {
      content: state(
        element("paragraph", [text("edited", { format: UNDERLINE })], {
          format: "right",
        }),
        paragraph(text("new", { format: STRIKE, style: "color: blue" })),
      ),
      _status: "published",
    });
    expect(answer.status, answer.message).toBe(200);
    const [first, second] = (
      (await held("pages", id)) as { root: { children: Node[] } }
    ).root.children;
    expect(first!.format).toBe("");
    expect((first!.children as Node[])[0]!.format).toBe(UNDERLINE);
    expect((second!.children as Node[])[0]).toMatchObject({
      format: 0,
      style: "",
    });
    // Another language holds none of it.
    const english = await patch(
      "pages",
      id,
      { title: "t", content: old, _status: "published" },
      "locale=en",
    );
    expect(english.status, english.message).toBe(200);
    expect(JSON.stringify(english.doc!.content)).not.toContain("center");
  });

  it("asks for a blocked element to be removed, changing nothing", async () => {
    const id = await made("pages");
    await plant(
      "pages",
      id,
      state(paragraph(text()), { type: "horizontalrule", version: 1 }),
    );
    const before = await liveRows(payload, "pages", id);
    const answer = await patch("pages", id, {
      title: "t",
      _status: "published",
    });
    expect(answer.status, answer.message).toBe(400);
    expect(answer.errors).toContainEqual(
      expect.objectContaining({
        path: "content",
        message: "Not allowed here: horizontalrule.",
      }),
    );
    expect(await liveRows(payload, "pages", id)).toBe(before);
    const fixed = await patch("pages", id, {
      content: state(paragraph(text())),
      _status: "published",
    });
    expect(fixed.status, fixed.message).toBe(200);
  });
});
