import { describe, expect, it } from "vitest";
import { bucketFor, createRateLimiter } from "@/lib/rateLimit";

const request = (
  path: string,
  init: { method?: string; headers?: Record<string, string> } = {},
) => new Request(`http://cms.test${path}`, init);

const login = (ip: string) =>
  request("/api/users/login", {
    method: "POST",
    headers: { "x-forwarded-for": ip },
  });

describe("rate limiting", () => {
  it("classifies auth, preview and token requests only", () => {
    expect(bucketFor(login("1.1.1.1"))).toBe("auth");
    expect(bucketFor(request("/api/Users/Login/", { method: "POST" }))).toBe(
      "auth",
    );
    expect(bucketFor(request("/api/users/%6Cogin", { method: "POST" }))).toBe(
      "auth",
    );
    expect(bucketFor(request("/api/preview-content/pages/1"))).toBe("preview");
    expect(
      bucketFor(
        request("/api/pages", {
          headers: { authorization: "api-tokens API-Key abc" },
        }),
      ),
    ).toBe("token");
    expect(bucketFor(request("/api/pages"))).toBeNull();
    expect(bucketFor(request("/api/healthz"))).toBeNull();
  });

  it("limits per IP, sends Retry-After, and resets after the window", () => {
    let time = 0;
    const check = createRateLimiter(
      { auth: 2, preview: 0, token: 0 },
      () => time,
    );
    expect(check(login("1.1.1.1"))).toBeNull();
    expect(check(login("1.1.1.1"))).toBeNull();
    const blocked = check(login("1.1.1.1"));
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get("Retry-After")).toBe("60");
    // A spoofed left-most entry does not give a new bucket.
    expect(check(login("9.9.9.9, 1.1.1.1"))?.status).toBe(429);
    expect(check(login("2.2.2.2"))).toBeNull();
    time = 60_000;
    expect(check(login("1.1.1.1"))).toBeNull();
  });

  it("treats 0 as disabled", () => {
    const check = createRateLimiter({ auth: 0, preview: 0, token: 0 });
    for (let i = 0; i < 100; i += 1) {
      expect(check(login("1.1.1.1"))).toBeNull();
    }
  });
});
