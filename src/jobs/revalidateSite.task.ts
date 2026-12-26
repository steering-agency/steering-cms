import type { TaskConfig } from "payload";
import { env } from "@/env";
import { getSiteSecrets } from "@/lib/siteSecrets";
import { HELD_MESSAGE, isHeld } from "@/lib/outboundHold";
import { logWebhookFailure, originOf } from "@/lib/logger";
import { checkResolvedTarget, validateOutboundUrl } from "@/lib/urlPolicy";
import { sendWebhook, WebhookDeliveryError } from "@/lib/webhook/send";

export type RevalidateSiteInput = {
  siteId: number | string;
  collection: string;
  slug?: string | null;
  previousSlug?: string | null;
  locale?: string | null;
  event: string;
  eventId: string;
};

export const revalidateSiteTask: TaskConfig<"revalidateSite"> = {
  slug: "revalidateSite",
  retries: { attempts: 3, backoff: { type: "exponential", delay: 2000 } },
  inputSchema: [
    { name: "siteId", type: "text", required: true },
    { name: "collection", type: "text", required: true },
    { name: "slug", type: "text" },
    { name: "previousSlug", type: "text" },
    { name: "locale", type: "text" },
    { name: "event", type: "text", required: true },
    { name: "eventId", type: "text", required: true },
  ],
  outputSchema: [
    { name: "skipped", type: "text" },
    { name: "status", type: "number" },
  ],
  handler: async ({ input, req, job }) => {
    const siteId = input.siteId;
    const secrets = await getSiteSecrets(req.payload, siteId);
    if (!secrets || !secrets.active || !secrets.revalidateUrl) {
      return { output: { skipped: "no-url" } };
    }
    if (!secrets.revalidateSecret) {
      return { output: { skipped: "no-url" } };
    }

    const production = env.NODE_ENV === "production";
    let policy = validateOutboundUrl(secrets.revalidateUrl, { production });
    let errorName = "UrlPolicyError";
    if (policy.ok) {
      try {
        policy = await checkResolvedTarget(policy.url, { production });
      } catch {
        errorName = "DnsLookupError";
        policy = { ok: false, reason: "DNS lookup failed." };
      }
    }
    if (!policy.ok) {
      logWebhookFailure(req.payload.logger, {
        siteId,
        eventId: input.eventId,
        collection: input.collection,
        event: input.event,
        errorName,
        targetOrigin: originOf(secrets.revalidateUrl),
      });
      throw new Error("Revalidation URL failed policy checks");
    }

    const body = JSON.stringify({
      siteId: secrets.slug,
      collection: input.collection,
      slug: input.slug ?? null,
      ...(input.previousSlug ? { previousSlug: input.previousSlug } : {}),
      locale: input.locale ?? null,
      event: input.event,
    });

    // The last guard: whatever started this job, a held database sends nothing.
    if (await isHeld(req.payload)) throw new Error(HELD_MESSAGE);

    try {
      const result = await sendWebhook({
        url: secrets.revalidateUrl,
        secret: secrets.revalidateSecret,
        body,
        eventId: input.eventId,
        timeoutMs: env.WEBHOOK_TIMEOUT_MS,
      });
      return { output: { status: result.status } };
    } catch (error) {
      const delivery =
        error instanceof WebhookDeliveryError ? error : undefined;
      logWebhookFailure(req.payload.logger, {
        siteId,
        eventId: input.eventId,
        collection: input.collection,
        event: input.event,
        attempt:
          typeof job.totalTried === "number" ? job.totalTried : undefined,
        status: delivery?.status,
        errorName:
          delivery?.errorName ??
          (error instanceof Error ? error.name : "Error"),
        errorCode: delivery?.errorCode,
        targetOrigin: originOf(secrets.revalidateUrl),
      });
      throw error instanceof Error
        ? error
        : new Error("Webhook delivery failed");
    }
  },
};
