import { describe, expect, it } from "vitest";
import { signWebhook, verifyWebhook } from "@/lib/webhook/sign";

const secret = "unit-test-revalidate-secret";
const body = JSON.stringify({ event: "publish", slug: "about" });

describe("webhook HMAC", () => {
  it("accepts a valid signature", () => {
    const now = 1_700_000_000;
    const { timestamp, signature } = signWebhook(secret, body, now);
    expect(verifyWebhook({ secret, body, timestamp, signature, now })).toBe(
      true,
    );
  });

  it("rejects a tampered body", () => {
    const now = 1_700_000_000;
    const { timestamp, signature } = signWebhook(secret, body, now);
    expect(
      verifyWebhook({
        secret,
        body: `${body} `,
        timestamp,
        signature,
        now,
      }),
    ).toBe(false);
  });

  it("rejects the wrong secret", () => {
    const now = 1_700_000_000;
    const { timestamp, signature } = signWebhook(secret, body, now);
    expect(
      verifyWebhook({
        secret: "other-secret",
        body,
        timestamp,
        signature,
        now,
      }),
    ).toBe(false);
  });

  it("rejects a stale timestamp older than 300 seconds", () => {
    const signedAt = 1_700_000_000;
    const { timestamp, signature } = signWebhook(secret, body, signedAt);
    expect(
      verifyWebhook({
        secret,
        body,
        timestamp,
        signature,
        now: signedAt + 301,
      }),
    ).toBe(false);
  });
});
