/**
 * A content record and an API token stay on their site, whoever asks and
 * however they ask.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { SITE_CONTENT } from "@/lib/siteOwned";
import { createSite, createUser, png, send } from "./fixtures";
import { getTestPayload, rest } from "./helpers";

type Content = (typeof SITE_CONTENT)[number];

const DRAFTS: readonly string[] = [
  "pages",
  "posts",
  "projects",
  "site-settings",
  "navigation",
  "footer",
];

describe("the site of a record", () => {
  let payload: Payload;
  let from: number;
  let to: number;
  let counter = 0;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    payload = await getTestPayload();
    from = await createSite(payload, "fixed-from", "en");
    to = await createSite(payload, "fixed-to", "en");
    for (const role of ["super-admin", "site-admin", "site-editor"] as const) {
      tokens[role] = (
        await createUser(payload, `fixed-${role}`, role, [from, to])
      ).token;
    }
  });

  const make = async (collection: Content): Promise<number> => {
    counter += 1;
    const value = `fixed-${counter}-${Date.now()}`;
    // One settings, menu and footer record per site.
    const site =
      collection === "site-settings" ||
      collection === "navigation" ||
      collection === "footer"
        ? await createSite(payload, value, "en")
        : from;
    const data = {
      pages: { title: value, slug: value },
      posts: { title: value, slug: value },
      projects: { title: value, slug: value, summary: "s" },
      media: { alt: "pixel" },
      categories: { name: value, slug: value, kind: "post" },
      redirects: { from: `/${value}`, to: "/x", type: "301" },
      "site-settings": {},
      navigation: {},
      footer: {},
    }[collection];
    const record = await payload.create({
      collection,
      locale: "en",
      data: { ...data, site } as never,
      draft: false,
      ...(collection === "media" && {
        file: {
          data: png,
          mimetype: "image/png",
          name: `${value}.png`,
          size: png.length,
        },
      }),
    });
    return record.id as number;
  };

  const siteOf = async (collection: Content, id: number) => {
    const found = [];
    for (const draft of DRAFTS.includes(collection) ? [false, true] : [false]) {
      const doc = (await payload.findByID({
        collection,
        id,
        draft,
        depth: 0,
      })) as { site?: unknown };
      found.push(doc.site);
    }
    return [...new Set(found)];
  };

  for (const collection of SITE_CONTENT) {
    it(`cannot be changed for ${collection}`, async () => {
      const id = await make(collection);
      const before = await siteOf(collection, id);
      const queries = DRAFTS.includes(collection) ? ["", "?draft=true"] : [""];
      // Site editors cannot write redirects, settings, menus or footers.
      for (const role of Object.keys(tokens)) {
        for (const query of queries) {
          for (const site of [to, null]) {
            const answer = await send(
              "PATCH",
              `/api/${collection}/${id}${query}`,
              { token: tokens[role] },
              { site },
            );
            const label = `${role} ${query} ${site}: ${answer.message}`;
            expect([400, 403, 404], label).toContain(answer.status);
            if (role === "super-admin") {
              expect(answer.status, label).toBe(400);
              expect(answer.errors.map((e) => e.path)).toContain("site");
            }
          }
        }
      }
      const bulk = await send(
        "PATCH",
        `/api/${collection}?where[id][equals]=${id}`,
        { token: tokens["super-admin"] },
        { site: to },
      );
      // A bulk update reports a message per document, without field paths.
      expect(bulk.errors.map((e) => e.message).join()).toMatch(/site/i);
      await expect(
        payload.update({ collection, id, data: { site: to } as never }),
      ).rejects.toThrow(/site/i);
      expect(await siteOf(collection, id)).toEqual(before);

      // Sending the same site back is not a change.
      const same = await send(
        "PATCH",
        `/api/${collection}/${id}${DRAFTS.includes(collection) ? "?draft=true" : ""}`,
        { token: tokens["super-admin"] },
        { site: before[0] },
      );
      expect(same.status, same.message).toBe(200);
    });
  }

  describe("an API token", () => {
    const issue = async () => {
      counter += 1;
      const value = `fixed-token-${counter}-${Date.now()}`;
      const token = await payload.create({
        collection: "api-tokens",
        data: { name: value, site: from, enableAPIKey: true },
      });
      return { id: token.id, apiKey: String(token.apiKey) };
    };

    const published = async (site: number) => {
      counter += 1;
      const value = `fixed-read-${counter}-${Date.now()}`;
      const page = await payload.create({
        collection: "pages",
        locale: "en",
        data: { title: value, slug: value, site, _status: "published" },
      });
      return page.id;
    };

    const reads = async (apiKey: string, page: number) =>
      (await rest(`/api/pages/${page}`, { apiKey })).status;

    it("cannot be moved to another site, and keeps reading its own", async () => {
      const { id, apiKey } = await issue();
      const own = await published(from);
      const other = await published(to);
      const superAdmin = { token: tokens["super-admin"] };

      for (const site of [to, null]) {
        const answer = await send(
          "PATCH",
          `/api/api-tokens/${id}`,
          superAdmin,
          { site },
        );
        expect(answer.status, answer.message).toBe(400);
        expect(answer.errors.map((e) => e.path)).toContain("site");
      }
      const bulk = await send(
        "PATCH",
        `/api/api-tokens?where[id][equals]=${id}`,
        superAdmin,
        { site: to },
      );
      expect(bulk.errors.map((e) => e.message).join()).toMatch(/site/i);
      await expect(
        payload.update({ collection: "api-tokens", id, data: { site: to } }),
      ).rejects.toThrow(/site/i);
      for (const role of ["site-admin", "site-editor"] as const) {
        const answer = await send(
          "PATCH",
          `/api/api-tokens/${id}`,
          { token: tokens[role] },
          { site: to },
        );
        expect(answer.status, role).toBe(403);
      }

      const stored = await payload.findByID({
        collection: "api-tokens",
        id,
        depth: 0,
      });
      expect(stored.site).toBe(from);
      expect(await reads(apiKey, own)).toBe(200);
      expect(await reads(apiKey, other)).toBe(404);
    });

    it("can still be renamed, given a new key and switched off", async () => {
      const { id, apiKey } = await issue();
      const own = await published(from);
      const superAdmin = { token: tokens["super-admin"] };
      const patch = (data: object) =>
        send("PATCH", `/api/api-tokens/${id}`, superAdmin, data);

      const renamed = await patch({ name: "renamed", site: from });
      expect(renamed.status, renamed.message).toBe(200);
      const next = `rotated-${id}-${Date.now()}-abcdefghijklmnop`;
      const rotated = await patch({ apiKey: next, enableAPIKey: true });
      expect(rotated.status, rotated.message).toBe(200);
      expect(await reads(apiKey, own)).not.toBe(200);
      expect(await reads(next, own)).toBe(200);
      const off = await patch({ active: false });
      expect(off.status, off.message).toBe(200);
      expect(await reads(next, own)).not.toBe(200);
    });
  });
});
