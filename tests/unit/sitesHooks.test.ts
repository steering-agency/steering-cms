import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Sites } from "@/collections/core/Sites";
import { validateSiteSecret } from "@/lib/secretPolicy";

vi.mock("@/env", () => ({ env: { NODE_ENV: "production" } }));

const run = (data: Record<string, unknown>, originalDoc?: object) =>
  (Sites.hooks!.beforeValidate![0] as (args: unknown) => unknown)({
    data,
    originalDoc,
  });

describe("Sites hook in production", () => {
  it.each(["revalidateUrl", "previewUrl"])("requires https for %s", (key) => {
    expect(() => run({ [key]: "http://example.com" })).toThrow("https://");
    expect(() => run({ [key]: "https://example.com" })).not.toThrow();
  });

  it("rejects a private target", () => {
    expect(() => run({ revalidateUrl: "https://192.168.0.10/hook" })).toThrow(
      "not allowed",
    );
  });
});

describe("manual site secrets", () => {
  it.each(["short", "a".repeat(64), "abcdefghij klmnopqrstuvwxyz012345"])(
    "rejects %j",
    (value) => {
      expect(validateSiteSecret(value)).not.toBe(true);
      expect(() => run({ previewSecret: value })).toThrow("previewSecret");
      expect(() => run({ revalidateSecret: value })).toThrow(
        "revalidateSecret",
      );
    },
  );

  it("accepts generated-style secrets", () => {
    expect(validateSiteSecret(randomBytes(32).toString("base64url"))).toBe(
      true,
    );
    expect(validateSiteSecret(randomBytes(32).toString("hex"))).toBe(true);
  });

  it("allows empty (generate) and unchanged stored values", () => {
    expect(() => run({ previewSecret: "" })).not.toThrow();
    expect(() =>
      run({ previewSecret: "old" }, { previewSecret: "old" }),
    ).not.toThrow();
  });
});
