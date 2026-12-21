export type UrlPolicyResult =
  { ok: true; url: URL } | { ok: false; reason: string };

/**
 * Policy for operator-configured outbound URLs (revalidation webhook, preview).
 * - absolute URL, no credentials, no fragment
 * - https only in production (http is allowed for local development)
 */
export function validateOutboundUrl(
  raw: unknown,
  options: { production: boolean },
): UrlPolicyResult {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, reason: "URL is required." };
  }
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "Must be an absolute URL." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, reason: "Only http(s) URLs are allowed." };
  }
  if (options.production && url.protocol !== "https:") {
    return { ok: false, reason: "https:// is required in production." };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "URLs must not contain credentials." };
  }
  if (url.hash) {
    return { ok: false, reason: "URLs must not contain a fragment." };
  }
  return { ok: true, url };
}
