import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";
import { png, publishedFields } from "./fixtures";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";
const suffix = Date.now();
const PAGES = 104;

type List = {
  docs: { id: number }[];
  limit: number;
  totalDocs: number;
  hasNextPage: boolean;
};

const TOKEN_READABLE = [
  "pages",
  "posts",
  "projects",
  "media",
  "redirects",
  "site-settings",
  "navigation",
  "footer",
  "sites",
];

describe("API token query caps", () => {
  let payload: Payload;
  let site: number;
  let key: string;
  let adminToken: string;
  let navigation: number;
  const pages: number[] = [];

  const list = async (query: string, path = "/api/pages") => {
    const response = await rest(`${path}?${query}`, { apiKey: key });
    expect(response.status, query).toBe(200);
    return (await response.json()) as List;
  };

  beforeAll(async () => {
    payload = await getTestPayload();
    site = (
      await payload.create({
        collection: "sites",
        data: {
          name: "Caps",
          slug: `caps-${suffix}`,
          locales: ["fa", "en"],
          defaultLocale: "en",
        },
        overrideAccess: true,
      })
    ).id;
    for (let i = 0; i < PAGES; i += 1) {
      pages.push(
        (
          await payload.create({
            collection: "pages",
            locale: "en",
            data: {
              title: `Caps ${i}`,
              slug: `caps-${i}-${suffix}`,
              site,
              _status: "published",
            },
            overrideAccess: true,
          })
        ).id,
      );
    }
    navigation = (
      await payload.create({
        collection: "navigation",
        locale: "en",
        data: {
          site,
          _status: "published",
          items: pages.slice(0, 8).map((value, i) => ({
            label: `Item ${i}`,
            type: "internal" as const,
            reference: { relationTo: "pages" as const, value },
          })),
        },
        overrideAccess: true,
      })
    ).id;
    key = String(
      (
        await payload.create({
          collection: "api-tokens",
          data: { name: "caps", site, enableAPIKey: true },
          overrideAccess: true,
        })
      ).apiKey,
    );
    const email = `caps-${suffix}@example.com`;
    await payload.create({
      collection: "users",
      data: { email, password, role: "super-admin" },
      overrideAccess: true,
    });
    adminToken = await login(payload, email, password);
  }, 300_000);

  it("is attached to every collection a token can read", () => {
    for (const collection of payload.config.collections) {
      if (!TOKEN_READABLE.includes(collection.slug)) continue;
      expect(collection.hooks.beforeOperation, collection.slug).toContain(
        forcePublishedForTokens,
      );
    }
  });

  it("caps the page size at 100", async () => {
    for (const query of [
      "limit=1000",
      "limit=0",
      "limit=-1",
      "limit=0&pagination=false",
      "limit=1000&pagination=false",
    ]) {
      const result = await list(query);
      expect(result.docs.length, query).toBe(100);
      expect(result.hasNextPage, query).toBe(true);
    }
  });

  it("returns the default 10 for pagination=false without a limit", async () => {
    const result = await list("pagination=false");
    expect(result.docs).toHaveLength(10);
    expect(result.limit).toBe(10);
    expect(result.totalDocs).toBe(PAGES);
    expect(result.hasNextPage).toBe(true);
  });

  it("reaches every document by paging until hasNextPage is false", async () => {
    const seen: number[] = [];
    let page = 0;
    let more = true;
    while (more && page < 5) {
      page += 1;
      const result = await list(`limit=100&page=${page}`);
      seen.push(...result.docs.map((doc) => doc.id));
      more = result.hasNextPage;
    }
    expect(page).toBe(2);
    expect(seen.sort()).toEqual([...pages].sort());
  });

  it("leaves smaller requests alone", async () => {
    expect((await list("limit=5")).docs).toHaveLength(5);
    expect((await list("")).docs).toHaveLength(10);
  });

  it("caps depth at 2 and still returns every related document", async () => {
    type Item = { reference: { value: { site?: unknown } } };
    const response = await rest(`/api/navigation/${navigation}?depth=10`, {
      apiKey: key,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      site: { id: number };
      items: Item[];
    };
    expect(body.items).toHaveLength(8);
    for (const item of body.items) {
      // Depth 1 is the page, depth 2 the page's site.
      expect(item.reference.value).toBeTypeOf("object");
      expect(item.reference.value.site).toBeTypeOf("object");
    }
    const listed = await list("depth=10&limit=0", "/api/navigation");
    expect(listed.limit).toBe(100);
  });

  it("populates more than ten related records in a single response", async () => {
    const images = [];
    for (let i = 0; i < 15; i += 1) {
      const image = await payload.create({
        collection: "media",
        locale: "en",
        data: { site, alt: `Image ${i}` },
        file: {
          name: `caps-${suffix}-${i}.png`,
          data: png,
          size: png.length,
          mimetype: "image/png",
        },
      });
      images.push({ image: image.id });
    }
    const project = await payload.create({
      collection: "projects",
      locale: "en",
      data: {
        ...(await publishedFields(payload, "projects", site)),
        site,
        title: "Images",
        slug: `caps-project-${suffix}`,
        sections: [{ blockType: "mediaGrid", layout: "grid", images }],
        _status: "published",
      },
    });
    const response = await rest(
      `/api/projects/${project.id}?depth=10&locale=en`,
      { apiKey: key },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      sections: { images: { image: { id: number; site: { id: number } } }[] }[];
    };
    expect(body.sections[0]!.images.map(({ image }) => image.id)).toEqual(
      images.map(({ image }) => image),
    );
    for (const { image } of body.sections[0]!.images)
      expect(image.site.id).toBe(site);
  });

  it("does not affect admin users", async () => {
    const response = await rest(
      "/api/pages?limit=0&where[site][equals]=" + site,
      {
        token: adminToken,
      },
    );
    expect(((await response.json()) as List).docs).toHaveLength(PAGES);
  });
});
