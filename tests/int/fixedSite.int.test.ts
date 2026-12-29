/** A content record stays on its site, whoever asks and however they ask. */
import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { SITE_CONTENT } from "@/lib/siteOwned";
import { createSite, createUser, png, send } from "./fixtures";
import { getTestPayload } from "./helpers";

type Content = (typeof SITE_CONTENT)[number];

const DRAFTS: readonly string[] = ["pages", "posts", "projects"];

describe("the site of a record", () => {
  let payload: Payload;
  let from: number;
  let to: number;
  let counter = 0;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    payload = await getTestPayload();
    from = await createSite(payload, "fixed-from");
    to = await createSite(payload, "fixed-to");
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
        ? await createSite(payload, value)
        : from;
    const data = {
      pages: { title: value, slug: value },
      posts: { title: value, slug: value },
      projects: { title: value, slug: value, summary: "s" },
      media: { alt: "pixel" },
      redirects: { from: `/${value}`, to: "/x", type: "301" },
      "site-settings": {},
      navigation: {},
      footer: {},
    }[collection];
    const record = await payload.create({
      collection,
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
        `/api/${collection}/${id}`,
        { token: tokens["super-admin"] },
        { site: before[0] },
      );
      expect(same.status, same.message).toBe(200);
    });
  }
});
