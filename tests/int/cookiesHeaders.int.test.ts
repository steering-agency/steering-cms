import { beforeAll, describe, expect, it } from "vitest";
import type { Payload } from "payload";
import { API, getTestPayload, rest } from "./helpers";

const password = "int-test-password-1";
const email = `cookies-${Date.now()}@example.com`;

describe("login cookie and security headers", () => {
  let payload: Payload;

  beforeAll(async () => {
    payload = await getTestPayload();
    await payload.create({
      collection: "users",
      data: { email, password, role: "super-admin" },
      overrideAccess: true,
    });
  }, 120_000);

  it("sets an HttpOnly, SameSite cookie that signs the user in", async () => {
    const response = await rest("/api/users/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/payload-token=/);
    expect(cookie).toMatch(/;\s*HttpOnly/i);
    expect(cookie).toMatch(/;\s*SameSite=Lax/i);
    expect(/;\s*Secure/i.test(cookie)).toBe(API.startsWith("https:"));

    const me = await rest("/api/users/me", {
      headers: { Cookie: cookie.split(";")[0]!, Origin: API },
    });
    const body = (await me.json()) as { user: { email: string } | null };
    expect(body.user?.email).toBe(email);
  });

  it("sends the security headers on pages and API responses", async () => {
    for (const path of ["/admin/login", "/api/healthz", "/api/users/me"]) {
      const { headers } = await rest(path);
      expect(headers.get("x-content-type-options"), path).toBe("nosniff");
      expect(headers.get("x-frame-options"), path).toBe("SAMEORIGIN");
      expect(headers.get("referrer-policy"), path).toBe(
        "strict-origin-when-cross-origin",
      );
    }
  });
});
