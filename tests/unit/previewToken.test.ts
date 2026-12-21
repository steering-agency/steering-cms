import { describe, expect, it } from "vitest";
import { createPreviewToken, verifyPreviewToken } from "@/lib/preview/token";

const secret = "unit-test-preview-secret";
const claims = {
  v: 1 as const,
  site: "site-a",
  collection: "pages",
  id: 12,
  slug: "about",
  locale: "fa",
  exp: 1_700_000_600,
};

describe("preview token", () => {
  it("accepts a valid token", () => {
    const token = createPreviewToken(claims, secret);
    expect(verifyPreviewToken(token, secret, 1_700_000_000)).toEqual(claims);
  });

  it("rejects an expired token", () => {
    const token = createPreviewToken(claims, secret);
    expect(verifyPreviewToken(token, secret, claims.exp)).toBeNull();
  });

  it("rejects a tampered token", () => {
    const token = createPreviewToken(claims, secret);
    const tampered = `${token.slice(0, -2)}aa`;
    expect(verifyPreviewToken(tampered, secret, 1_700_000_000)).toBeNull();
  });

  it("rejects a token signed with another site secret", () => {
    const token = createPreviewToken(claims, secret);
    expect(
      verifyPreviewToken(token, "other-site-secret", 1_700_000_000),
    ).toBeNull();
  });
});
