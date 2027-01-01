import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";
const suffix = Date.now();
const json = { "Content-Type": "application/json" };
const DENIED = [400, 403, 404];

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** A site-admin of site A against everything that belongs to site B. */
describe("tenant isolation", () => {
  let payload: Payload;
  let token: string;
  let siteA: number;
  let siteB: number;
  let pageA: number;
  const b: Record<string, number> = {};

  const get = (path: string) => rest(path, { token });
  const send = (path: string, method: string, body?: object) =>
    rest(path, {
      token,
      method,
      headers: json,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  const siteOf = async (id: number) =>
    (
      (await payload.findByID({
        collection: "pages",
        id,
        depth: 0,
        overrideAccess: true,
      })) as { site?: unknown }
    ).site;

  beforeAll(async () => {
    payload = await getTestPayload();
    const site = async (key: string) =>
      (
        await payload.create({
          collection: "sites",
          data: {
            name: `Iso ${key}`,
            slug: `iso-${key}-${suffix}`,
            locales: ["fa", "en"],
            defaultLocale: "en",
          },
          overrideAccess: true,
        })
      ).id;
    siteA = await site("a");
    siteB = await site("b");

    const email = `admin-iso-${suffix}@example.com`;
    await payload.create({
      collection: "users",
      data: {
        email,
        password,
        role: "site-admin",
        sites: [{ site: siteA }],
      },
      overrideAccess: true,
    });
    token = await login(payload, email, password);

    const page = async (site: number, key: string) =>
      (
        await payload.create({
          collection: "pages",
          locale: "en",
          data: {
            title: `Iso ${key}`,
            slug: `iso-page-${key}-${suffix}`,
            site,
            _status: "published",
          },
          overrideAccess: true,
        })
      ).id;
    pageA = await page(siteA, "a");
    b.pages = await page(siteB, "b");
    b.users = (
      await payload.create({
        collection: "users",
        data: {
          email: `editor-iso-b-${suffix}@example.com`,
          password,
          role: "site-editor",
          sites: [{ site: siteB }],
        },
        overrideAccess: true,
      })
    ).id;
    b.media = (
      await payload.create({
        collection: "media",
        locale: "en",
        data: { alt: "iso", site: siteB },
        file: {
          data: png,
          mimetype: "image/png",
          name: `iso-${suffix}.png`,
          size: png.length,
        },
        overrideAccess: true,
      })
    ).id;
    b.redirects = (
      await payload.create({
        collection: "redirects",
        data: { from: "/old", to: "/new", type: "301", site: siteB },
        overrideAccess: true,
      })
    ).id;
    b["site-settings"] = (
      await payload.create({
        collection: "site-settings",
        data: { site: siteB },
        overrideAccess: true,
      })
    ).id;
    b.navigation = (
      await payload.create({
        collection: "navigation",
        locale: "en",
        data: {
          site: siteB,
          items: [
            {
              label: "Contact",
              type: "external",
              url: "https://example.test/",
            },
          ],
        },
        overrideAccess: true,
      })
    ).id;
    b.footer = (
      await payload.create({
        collection: "footer",
        data: { site: siteB },
        overrideAccess: true,
      })
    ).id;
    b.sites = siteB;
  }, 120_000);

  it.each([
    "sites",
    "pages",
    "media",
    "redirects",
    "site-settings",
    "navigation",
    "footer",
    "users",
  ])("cannot list, read, change or delete %s of site B", async (slug) => {
    const list = await get(`/api/${slug}?limit=100&depth=0`);
    expect(list.status).toBe(200);
    const { docs } = (await list.json()) as { docs: { id: number }[] };
    expect(docs.map((doc) => doc.id)).not.toContain(b[slug]);
    expect(DENIED).toContain((await get(`/api/${slug}/${b[slug]}`)).status);
    expect(DENIED).toContain(
      (await send(`/api/${slug}/${b[slug]}`, "PATCH", { name: "taken" }))
        .status,
    );
    expect(DENIED).toContain(
      (await send(`/api/${slug}/${b[slug]}`, "DELETE")).status,
    );
    await expect(
      payload.findByID({
        collection: slug as "pages",
        id: b[slug]!,
        overrideAccess: true,
      }),
    ).resolves.toBeTruthy();
  });

  it("cannot see site B's versions", async () => {
    const response = await get("/api/pages/versions?limit=100&depth=0");
    expect(response.status).toBe(200);
    const { docs } = (await response.json()) as {
      docs: { parent: number }[];
    };
    expect(docs.map((doc) => doc.parent)).not.toContain(b.pages);
  });

  it("cannot create a document in site B", async () => {
    const response = await send("/api/pages", "POST", {
      title: "planted",
      slug: `planted-${suffix}`,
      site: siteB,
    });
    expect(DENIED).toContain(response.status);
  });

  it("cannot move a document to site B", async () => {
    await send(`/api/pages/${pageA}`, "PATCH", { site: siteB });
    expect(await siteOf(pageA)).toBe(siteA);
    await send(`/api/pages?where[id][equals]=${pageA}`, "PATCH", {
      site: siteB,
    });
    expect(await siteOf(pageA)).toBe(siteA);
  });
});
