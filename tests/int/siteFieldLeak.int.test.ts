import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { getSiteSecrets } from "@/lib/siteSecrets";
import { createPreviewToken } from "@/lib/preview/token";
import { getTestPayload, login, rest, restrictedKeysPresent } from "./helpers";

const password = "int-test-password-1";

describe("site restricted fields", () => {
  let payload: Payload;
  let siteA: number;
  let adminToken: string;
  let editorToken: string;
  let apiKey: string;
  let pageId: number;
  let apiTokenId: number;

  beforeAll(async () => {
    payload = await getTestPayload();
    const suffix = Date.now();

    const superUser = await payload.create({
      collection: "users",
      data: {
        email: `super-leak-${suffix}@example.com`,
        password,
        name: "Super",
        role: "super-admin",
      },
      overrideAccess: true,
    });

    const site = await payload.create({
      collection: "sites",
      data: {
        name: "Leak A",
        slug: `leak-a-${suffix}`,
        locales: ["fa", "en"],
        defaultLocale: "en",
        revalidateUrl: "http://localhost:3999/revalidate",
        previewUrl: "http://localhost:3999",
      },
      overrideAccess: true,
    });
    siteA = site.id;

    await payload.create({
      collection: "users",
      data: {
        email: `admin-leak-${suffix}@example.com`,
        password,
        name: "Admin A",
        role: "site-admin",
        sites: [{ site: siteA }],
      },
      overrideAccess: true,
    });
    await payload.create({
      collection: "users",
      data: {
        email: `editor-leak-${suffix}@example.com`,
        password,
        name: "Editor A",
        role: "site-editor",
        sites: [{ site: siteA }],
      },
      overrideAccess: true,
    });

    const tokenDoc = await payload.create({
      collection: "api-tokens",
      data: {
        name: "Leak token",
        site: siteA,
        enableAPIKey: true,
      },
      overrideAccess: true,
    });
    apiTokenId = tokenDoc.id;
    apiKey = String(tokenDoc.apiKey ?? "");

    const page = await payload.create({
      collection: "pages",
      locale: "en",
      data: {
        title: "Leak page",
        slug: `leak-page-${suffix}`,
        site: siteA,
        _status: "published",
      },
      overrideAccess: true,
    });
    pageId = page.id;

    adminToken = await login(
      payload,
      `admin-leak-${suffix}@example.com`,
      password,
    );
    editorToken = await login(
      payload,
      `editor-leak-${suffix}@example.com`,
      password,
    );

    const superToken = await login(
      payload,
      `super-leak-${suffix}@example.com`,
      password,
    );
    const superSites = await rest("/api/sites", { token: superToken });
    const superBody = await superSites.json();
    expect(restrictedKeysPresent(superBody).length).toBeGreaterThan(0);
    void superUser;
    void pageId;
  }, 120_000);

  const paths = () => [
    "/api/sites",
    "/api/pages?depth=1",
    "/api/pages?depth=2",
    "/api/users/me?depth=1",
    `/api/api-tokens/${apiTokenId}?depth=1`,
  ];

  it("hides restricted fields from site-admin, site-editor, and tokens", async () => {
    for (const token of [adminToken, editorToken]) {
      for (const path of paths()) {
        const response = await rest(path, { token });
        const body = await response.json();
        expect(restrictedKeysPresent(body), path).toEqual([]);
      }
    }
    for (const path of [
      "/api/sites",
      "/api/pages?depth=1",
      "/api/pages?depth=2",
    ]) {
      const response = await rest(path, { apiKey });
      const body = await response.json();
      expect(restrictedKeysPresent(body), path).toEqual([]);
    }
  });

  it("hides restricted fields from preview-content", async () => {
    const secrets = await getSiteSecrets(payload, siteA);
    expect(secrets?.previewSecret).toBeTruthy();
    const draft = await payload.create({
      collection: "pages",
      locale: "en",
      data: {
        title: "Leak draft",
        slug: `leak-draft-${Date.now()}`,
        site: siteA,
        _status: "draft",
      },
      draft: true,
      overrideAccess: true,
    });
    const token = createPreviewToken(
      {
        v: 1,
        site: secrets!.slug,
        collection: "pages",
        id: draft.id,
        slug: typeof draft.slug === "string" ? draft.slug : null,
        locale: "fa",
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      secrets!.previewSecret!,
    );
    const response = await fetch(
      `${process.env.CMS_PUBLIC_URL ?? "http://localhost:3000"}/api/preview-content/pages/${draft.id}?locale=fa`,
      { headers: { "X-Preview-Token": token } },
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(restrictedKeysPresent(body)).toEqual([]);
  });
});
