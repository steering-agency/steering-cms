import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { getSiteSecrets } from "@/lib/siteSecrets";
import { getTestPayload, login, rest } from "./helpers";

const password = "int-test-password-1";

describe("site restricted field writes", () => {
  let payload: Payload;
  let siteId: number;
  const tokens: Record<string, string> = {};
  let apiKey: string;

  const attempt = {
    revalidateUrl: "https://attacker.example/stolen",
    revalidateSecret: "attacker-secret-0123456789-abcdefghij",
    previewUrl: "https://attacker.example",
    previewSecret: "attacker-secret-abcdefghij-0123456789",
  };

  const patch = (auth: { token?: string; apiKey?: string }) =>
    rest(`/api/sites/${siteId}`, {
      ...auth,
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Renamed", ...attempt }),
    });

  beforeAll(async () => {
    payload = await getTestPayload();
    const suffix = Date.now();
    const site = await payload.create({
      collection: "sites",
      data: {
        name: "Write A",
        slug: `write-a-${suffix}`,
        locales: ["fa", "en"],
        defaultLocale: "fa",
        revalidateUrl: "https://frontend.example/revalidate",
        previewUrl: "https://frontend.example",
      },
      overrideAccess: true,
    });
    siteId = site.id;

    for (const role of ["super-admin", "site-admin", "site-editor"] as const) {
      const email = `${role}-write-${suffix}@example.com`;
      await payload.create({
        collection: "users",
        data: {
          email,
          password,
          role,
          sites: role === "super-admin" ? [] : [{ site: siteId }],
        },
        overrideAccess: true,
      });
      tokens[role] = await login(payload, email, password);
    }

    const apiToken = await payload.create({
      collection: "api-tokens",
      data: { name: "Write token", site: siteId, enableAPIKey: true },
      overrideAccess: true,
    });
    apiKey = String(apiToken.apiKey ?? "");
  }, 120_000);

  it("ignores a site-admin's restricted fields", async () => {
    const before = await getSiteSecrets(payload, siteId);
    const response = await patch({ token: tokens["site-admin"] });
    expect(response.status).toBe(200);
    expect(
      ((await response.json()) as { doc: { name: string } }).doc.name,
    ).toBe("Renamed");
    expect(await getSiteSecrets(payload, siteId)).toEqual(before);
  });

  it("denies site-editor, API token and anonymous writes", async () => {
    const before = await getSiteSecrets(payload, siteId);
    for (const auth of [{ token: tokens["site-editor"] }, { apiKey }, {}]) {
      expect((await patch(auth)).status).toBe(403);
    }
    expect(await getSiteSecrets(payload, siteId)).toEqual(before);
  });

  it("rejects a weak manual secret from a super-admin", async () => {
    const response = await rest(`/api/sites/${siteId}`, {
      token: tokens["super-admin"],
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ previewSecret: "weak" }),
    });
    expect(response.status).toBe(400);
  });

  it("lets a super-admin set and rotate secrets", async () => {
    const set = await rest(`/api/sites/${siteId}`, {
      token: tokens["super-admin"],
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ previewSecret: attempt.previewSecret }),
    });
    expect(set.status).toBe(200);
    const rotate = await rest(`/api/sites/${siteId}`, {
      token: tokens["super-admin"],
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ previewSecret: "" }),
    });
    expect(rotate.status).toBe(200);
    const secrets = await getSiteSecrets(payload, siteId);
    expect(secrets?.previewSecret).toHaveLength(43);
  });
});
