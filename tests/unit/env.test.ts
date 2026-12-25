import { afterEach, describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/env";

const base = {
  PAYLOAD_SECRET: "x".repeat(40),
  DATABASE_URI: "postgres://user:pass@localhost:5432/cms",
  CMS_PUBLIC_URL: "https://cms.example.com",
  CMS_INSTANCE_ID: "unit",
};

const production = (overrides: Record<string, string>) => () =>
  parseEnv({ ...base, NODE_ENV: "production", ...overrides });

describe("production environment guards", () => {
  it("refuses http for a non-local address", () => {
    for (const url of [
      "http://cms.example.com",
      "HTTP://cms.example.com",
      "http://10.0.0.5:3000",
      "http://localhost.example.com",
      "http://127.example.com",
    ]) {
      expect(production({ CMS_PUBLIC_URL: url }), url).toThrow(
        /CMS_PUBLIC_URL/,
      );
    }
  });

  it("allows https, and http on localhost", () => {
    for (const url of [
      "https://cms.example.com",
      "http://localhost:3000",
      "http://app.localhost",
      "http://127.0.0.1:3000",
      "http://[::1]:3000",
    ]) {
      expect(production({ CMS_PUBLIC_URL: url }), url).not.toThrow();
    }
  });

  it("refuses PAYLOAD_DROP_DATABASE", () => {
    expect(production({ PAYLOAD_DROP_DATABASE: "true" })).toThrow(
      /PAYLOAD_DROP_DATABASE/,
    );
    expect(production({ PAYLOAD_DROP_DATABASE: "false" })).not.toThrow();
  });

  it("leaves development alone", () => {
    expect(() =>
      parseEnv({
        ...base,
        CMS_PUBLIC_URL: "http://cms.example.com",
        PAYLOAD_DROP_DATABASE: "true",
      }),
    ).not.toThrow();
  });
});

describe("login cookie", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const cookiesFor = async (url: string) => {
    vi.stubEnv("CMS_PUBLIC_URL", url);
    vi.resetModules();
    const { Users } = await import("@/collections/core/Users");
    return (Users.auth as { cookies: unknown }).cookies;
  };

  it("is Secure for an https URL only", async () => {
    expect(await cookiesFor("https://cms.example.com")).toEqual({
      secure: true,
      sameSite: "Lax",
    });
    expect(await cookiesFor("http://localhost:3000")).toEqual({
      secure: false,
      sameSite: "Lax",
    });
  });
});
