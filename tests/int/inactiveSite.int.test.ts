import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { buildAdminPreview } from "@/lib/preview/adminPreview";
import { createPreviewToken } from "@/lib/preview/token";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";
const suffix = Date.now();
const previewSecret = "inactive-site-preview-secret-0123456789";
const siteSlug = `inactive-${suffix}`;

describe("deactivated site", () => {
  let payload: Payload;
  let site: number;
  let page: number;
  let key: string;
  let adminToken: string;

  const asToken = (path: string) => rest(path, { apiKey: key });

  const setActive = (active: boolean) =>
    payload.update({
      collection: "sites",
      id: site,
      data: { active },
      overrideAccess: true,
    });

  const paths = () => [
    "/api/pages",
    `/api/pages/${page}`,
    "/api/pages?draft=true",
    "/api/posts",
    ...(payload.config.collections.some((c) => c.slug === "projects")
      ? ["/api/projects"]
      : []),
    "/api/media",
    "/api/redirects",
    "/api/site-settings",
    "/api/navigation",
    "/api/footer",
    "/api/sites",
    `/api/sites/${site}`,
    "/api/pages/count",
  ];

  const preview = () => {
    const token = createPreviewToken(
      {
        v: 1,
        site: siteSlug,
        collection: "pages",
        id: page,
        slug: null,
        locale: null,
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      previewSecret,
    );
    return rest(`/api/preview-content/pages/${page}`, {
      headers: { "x-preview-token": token },
    });
  };

  const adminPreviewLink = async () => {
    const doc = await payload.findByID({
      collection: "pages",
      id: page,
      depth: 0,
      overrideAccess: true,
    });
    const { user } = await payload.auth({
      headers: new Headers({ Authorization: `JWT ${adminToken}` }),
    });
    return buildAdminPreview("pages")(
      doc as unknown as Record<string, unknown>,
      { locale: "fa", req: { payload, user } as never, token: null },
    );
  };

  beforeAll(async () => {
    payload = await getTestPayload();
    site = (
      await payload.create({
        collection: "sites",
        data: {
          name: "Inactive",
          slug: siteSlug,
          locales: ["fa", "en"],
          defaultLocale: "en",
          previewUrl: "http://localhost:3999",
          previewSecret,
        },
        overrideAccess: true,
      })
    ).id;
    page = (
      await payload.create({
        collection: "pages",
        locale: "en",
        data: {
          title: "Page",
          slug: `inactive-page-${suffix}`,
          site,
          _status: "published",
        },
        overrideAccess: true,
      })
    ).id;
    key = String(
      (
        await payload.create({
          collection: "api-tokens",
          data: { name: "inactive site", site, enableAPIKey: true },
          overrideAccess: true,
        })
      ).apiKey,
    );
    const email = `inactive-${suffix}@example.com`;
    await payload.create({
      collection: "users",
      data: { email, password, role: "super-admin" },
      overrideAccess: true,
    });
    adminToken = await login(payload, email, password);
  }, 120_000);

  it("serves tokens and previews while the site is active", async () => {
    for (const path of paths()) {
      expect((await asToken(path)).status, path).toBe(200);
    }
    expect((await preview()).status).toBe(200);
    expect(await adminPreviewLink()).toContain("/api/preview?token=");
  });

  it("answers 403 to tokens and 401 to previews once deactivated", async () => {
    await setActive(false);
    for (const path of paths()) {
      expect((await asToken(path)).status, path).toBe(403);
    }
    expect((await preview()).status).toBe(401);
    expect(await adminPreviewLink()).toBeNull();
  });

  it("serves them again after reactivation", async () => {
    await setActive(true);
    expect((await asToken("/api/pages")).status).toBe(200);
    expect((await preview()).status).toBe(200);
  });
});
