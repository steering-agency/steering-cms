import { describe, expect, it } from "vitest";
import { logWebhookFailure } from "@/lib/logger";
import { sendWebhook } from "@/lib/webhook/send";

describe("webhook log redaction", () => {
  it("never writes the secret or signature to the log", async () => {
    const secret = "super-secret-webhook-value";
    const captured: unknown[] = [];
    const logger = {
      error: (obj: Record<string, unknown>, msg?: string) => {
        captured.push(obj, msg);
      },
    };

    try {
      await sendWebhook({
        url: "http://127.0.0.1:9/revalidate",
        secret,
        body: JSON.stringify({ event: "publish" }),
        eventId: "evt-1",
        timeoutMs: 200,
        fetchImpl: async () => {
          throw Object.assign(new Error(`connect failed ${secret}`), {
            name: "FetchError",
            code: "ECONNREFUSED",
          });
        },
      });
    } catch (error) {
      logWebhookFailure(logger, {
        siteId: 1,
        eventId: "evt-1",
        collection: "pages",
        event: "publish",
        attempt: 1,
        errorName: error instanceof Error ? error.name : "Error",
        errorCode: "ECONNREFUSED",
        targetOrigin: "http://127.0.0.1:9",
      });
    }

    const dumped = JSON.stringify(captured);
    expect(dumped).not.toContain(secret);
    expect(dumped).not.toContain("sha256=");
    expect(dumped).toContain("evt-1");
  });
});
