import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { getTestPayload, rest } from "./helpers";

describe("API token access", () => {
  let payload: Payload;
  let keyA: string;
  let publishedA: number;
  let draftA: number;
  let publishedB: number;
  let inactiveKey: string;

  beforeAll(async () => {
    payload = await getTestPayload();
    const suffix = Date.now();
    const siteA = await payload.create({
      collection: "sites",
      data: {
        name: "Token A",
        slug: `token-a-${suffix}`,
        locales: ["fa", "en"],
        defaultLocale: "en",
      },
      overrideAccess: true,
    });
    const siteB = await payload.create({
      collection: "sites",
      data: {
        name: "Token B",
        slug: `token-b-${suffix}`,
        locales: ["fa", "en"],
        defaultLocale: "en",
      },
      overrideAccess: true,
    });

    const tokenA = await payload.create({
      collection: "api-tokens",
      data: { name: "A", site: siteA.id, enableAPIKey: true },
      overrideAccess: true,
    });
    keyA = String(tokenA.apiKey ?? "");
    const inactive = await payload.create({
      collection: "api-tokens",
      data: {
        name: "inactive",
        site: siteA.id,
        enableAPIKey: true,
        active: false,
      },
      overrideAccess: true,
    });
    inactiveKey = String(inactive.apiKey ?? "");

    publishedA = (
      await payload.create({
        collection: "pages",
        locale: "en",
        data: {
          title: "Published A",
          slug: `pub-a-${suffix}`,
          site: siteA.id,
          _status: "published",
        },
        overrideAccess: true,
      })
    ).id;
    draftA = (
      await payload.create({
        collection: "pages",
        locale: "en",
        data: {
          title: "Draft A",
          slug: `draft-a-${suffix}`,
          site: siteA.id,
          _status: "draft",
        },
        draft: true,
        overrideAccess: true,
      })
    ).id;
    publishedB = (
      await payload.create({
        collection: "pages",
        locale: "en",
        data: {
          title: "Published B",
          slug: `pub-b-${suffix}`,
          site: siteB.id,
          _status: "published",
        },
        overrideAccess: true,
      })
    ).id;
  }, 120_000);

  it("lists only published pages for the bound site", async () => {
    const response = await rest("/api/pages?limit=100", { apiKey: keyA });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      docs: { id: number; _status?: string }[];
    };
    const ids = body.docs.map((doc) => doc.id);
    expect(ids).toContain(publishedA);
    expect(ids).not.toContain(draftA);
    expect(ids).not.toContain(publishedB);
    expect(body.docs.every((doc) => doc._status === "published")).toBe(true);
  });

  it("does not return drafts when draft=true", async () => {
    const response = await rest("/api/pages?draft=true&limit=100", {
      apiKey: keyA,
    });
    const body = (await response.json()) as { docs: { id: number }[] };
    expect(body.docs.map((doc) => doc.id)).not.toContain(draftA);
  });

  it("forbids versions, writes, and the other site's document", async () => {
    expect((await rest("/api/pages/versions", { apiKey: keyA })).status).toBe(
      403,
    );
    expect(
      (
        await rest("/api/pages", {
          apiKey: keyA,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "Nope" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await rest(`/api/pages/${publishedA}`, {
          apiKey: keyA,
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "Nope" }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await rest(`/api/pages/${publishedA}`, {
          apiKey: keyA,
          method: "DELETE",
        })
      ).status,
    ).toBe(403);
    const other = await rest(`/api/pages/${publishedB}`, { apiKey: keyA });
    expect([403, 404]).toContain(other.status);
  });

  it("rejects an inactive token", async () => {
    const response = await rest("/api/pages", { apiKey: inactiveKey });
    expect([401, 403]).toContain(response.status);
  });
});
