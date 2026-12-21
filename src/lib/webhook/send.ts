import { signWebhook } from "./sign";

/**
 * Error with a sanitized message. It NEVER carries the URL, headers, body,
 * secret, signature or the raw fetch error message.
 */
export class WebhookDeliveryError extends Error {
  readonly status: number | undefined;
  readonly errorName: string;
  readonly errorCode: string | undefined;

  constructor(args: {
    status?: number | undefined;
    errorName: string;
    errorCode?: string | undefined;
  }) {
    super(
      args.status
        ? `Webhook endpoint responded with HTTP ${args.status}`
        : `Webhook delivery failed (${args.errorName})`,
    );
    this.name = "WebhookDeliveryError";
    this.status = args.status;
    this.errorName = args.errorName;
    this.errorCode = args.errorCode;
  }
}

export type SendWebhookArgs = {
  url: string;
  secret: string;
  body: string;
  eventId: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  now?: number;
};

export async function sendWebhook({
  url,
  secret,
  body,
  eventId,
  timeoutMs,
  fetchImpl = fetch,
  now,
}: SendWebhookArgs): Promise<{ status: number }> {
  const { timestamp, signature } = signWebhook(secret, body, now);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "Content-Type": "application/json",
        "X-Steering-Timestamp": String(timestamp),
        "X-Steering-Signature": signature,
        "X-Steering-Event-Id": eventId,
      },
      body,
    });
  } catch (error) {
    const err = error as { name?: unknown; code?: unknown; cause?: unknown };
    const cause = err.cause as { code?: unknown } | undefined;
    const code = typeof err.code === "string" ? err.code : cause?.code;
    throw new WebhookDeliveryError({
      errorName: typeof err.name === "string" ? err.name : "Error",
      errorCode: typeof code === "string" ? code : undefined,
    });
  }
  if (!response.ok) {
    throw new WebhookDeliveryError({
      status: response.status,
      errorName: "HttpError",
    });
  }
  return { status: response.status };
}
