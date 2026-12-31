/** A site that still holds anything cannot be deleted. */
import { sql } from "@payloadcms/db-postgres";
import { beforeAll, describe, expect, it } from "vitest";
import type { CollectionSlug, Payload } from "payload";
import { SITE_OWNED } from "@/lib/siteOwned";
import { createSite, createUser, png, query, send } from "./fixtures";
import { getTestPayload } from "./helpers";

type Owned = (typeof SITE_OWNED)[number];

describe("site deletion", () => {
  let payload: Payload;
  let token: string;

  beforeAll(async () => {
    payload = await getTestPayload();
    token = (await createUser(payload, "deletion", "super-admin")).token;
  });

  const make: Record<Owned, (site: number) => Promise<{ id: number }>> = {
    // A draft that was never published is content too.
    pages: (site) =>
      payload.create({
        collection: "pages",
        data: { title: "Draft", slug: "draft", site },
        draft: true,
      }),
    posts: (site) =>
      payload.create({
        collection: "posts",
        draft: true,
        data: { title: "Post", slug: "post", site, _status: "draft" },
      }),
    projects: (site) =>
      payload.create({
        collection: "projects",
        data: { title: "P", slug: "p", summary: "s", site },
        draft: true,
      }),
    categories: (site) =>
      payload.create({
        collection: "categories",
        locale: "en",
        data: {
          name: "Post category",
          slug: "post-category",
          kind: "post",
          site,
        },
      }),
    media: (site) =>
      payload.create({
        collection: "media",
        locale: "en",
        data: { alt: "pixel", site },
        file: {
          data: png,
          mimetype: "image/png",
          name: `owned-${site}.png`,
          size: png.length,
        },
      }),
    redirects: (site) =>
      payload.create({
        collection: "redirects",
        data: { from: "/a", to: "/b", type: "301", site },
        draft: false,
      }),
    "site-settings": (site) =>
      payload.create({
        collection: "site-settings",
        data: { site },
        draft: false,
      }),
    navigation: (site) =>
      payload.create({
        collection: "navigation",
        data: { site },
        draft: false,
      }),
    footer: (site) =>
      payload.create({ collection: "footer", data: { site }, draft: false }),
    "api-tokens": (site) =>
      payload.create({
        collection: "api-tokens",
        data: { name: "owned", site, enableAPIKey: true },
        draft: false,
      }),
  };

  const exists = async (collection: CollectionSlug, id: number) =>
    (await payload.count({ collection, where: { id: { equals: id } } }))
      .totalDocs === 1;

  for (const collection of SITE_OWNED) {
    it(`is refused while the site has ${collection}`, async () => {
      const site = await createSite(payload, `has-${collection}`, "en");
      const record = await make[collection](site);

      const answer = await send("DELETE", `/api/sites/${site}`, { token });
      expect(answer.status, answer.message).toBe(409);
      expect(answer.message).toContain(`${collection}: 1`);
      await expect(
        payload.delete({ collection: "sites", id: site }),
      ).rejects.toThrow(/cannot be deleted/);
      expect(await exists("sites", site)).toBe(true);
      expect(await exists(collection, record.id)).toBe(true);

      await payload.delete({ collection, id: record.id });
      const after = await send("DELETE", `/api/sites/${site}`, { token });
      expect(after.status, after.message).toBe(200);
      expect(await exists("sites", site)).toBe(false);
    });
  }

  it("counts a record that is still being added when the delete arrives", async () => {
    const site = await createSite(payload, "racing");
    const transactionID = (await payload.db.beginTransaction())!;
    await payload.create({
      collection: "redirects",
      data: { site, from: "/racing", to: "/there", type: "301" },
      draft: false,
      req: { transactionID },
    });
    const deleting = send("DELETE", `/api/sites/${site}`, { token });
    // Until the delete is waiting for the site's row.
    await expect
      .poll(
        async () =>
          (
            await query(
              payload,
              sql`SELECT 1 FROM pg_stat_activity
                   WHERE datname = current_database()
                     AND wait_event_type = 'Lock'
                     AND query LIKE '%FOR UPDATE%'`,
            )
          ).length,
        { timeout: 20_000 },
      )
      .toBe(1);
    await payload.db.commitTransaction(transactionID);

    const answer = await deleting;
    expect(answer.status, answer.message).toBe(409);
    expect(await exists("sites", site)).toBe(true);
  });

  it("deletes an empty site, and a bulk delete spares a used one", async () => {
    const empty = await createSite(payload, "bulk-empty");
    const used = await createSite(payload, "bulk-used");
    const page = await make.pages(used);
    const member = await createUser(payload, "member", "site-editor", [
      empty,
      used,
    ]);

    const answer = await send(
      "DELETE",
      `/api/sites?where[id][in][0]=${empty}&where[id][in][1]=${used}`,
      { token },
    );
    expect(answer.errors.map((e) => e.message).join()).toContain(
      "cannot be deleted",
    );
    expect(await exists("sites", empty)).toBe(false);
    expect(await exists("sites", used)).toBe(true);
    expect(await exists("pages", page.id)).toBe(true);
    const user = await payload.findByID({
      collection: "users",
      id: member.id,
      depth: 0,
    });
    // The database empties the row of a deleted site before Payload's own
    // cleanup looks for it.
    expect((user.sites ?? []).map((row) => row.site).filter(Boolean)).toEqual([
      used,
    ]);
  });
});
