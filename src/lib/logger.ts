export type LoggerLike = {
  error: (obj: Record<string, unknown>, msg?: string) => unknown;
  warn?: (obj: Record<string, unknown>, msg?: string) => unknown;
};

export type WebhookLogFields = {
  siteId?: number | string | undefined;
  eventId?: string | undefined;
  collection?: string | undefined;
  event?: string | undefined;
  attempt?: number | undefined;
  status?: number | undefined;
  errorName?: string | undefined;
  errorCode?: string | undefined;
  /** Origin only (scheme + host + port). Never a path or query string. */
  targetOrigin?: string | undefined;
};

const ALLOWED_KEYS = [
  "siteId",
  "eventId",
  "collection",
  "event",
  "attempt",
  "status",
  "errorName",
  "errorCode",
  "targetOrigin",
] as const;

/**
 * Log a webhook failure using an allow-list of fields. Secrets, signatures,
 * headers, bodies, query strings, raw error messages and stacks are never
 * logged.
 */
export function logWebhookFailure(
  logger: LoggerLike,
  fields: WebhookLogFields,
): void {
  const safe: Record<string, unknown> = {};
  for (const key of ALLOWED_KEYS) {
    const value = fields[key];
    if (value !== undefined) safe[key] = value;
  }
  logger.error(safe, "Revalidation webhook failed");
}

export function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}
