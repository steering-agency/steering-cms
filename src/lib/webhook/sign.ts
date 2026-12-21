import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE_PREFIX = "sha256=";
export const DEFAULT_TOLERANCE_SECONDS = 300;

/** hex(HMAC_SHA256(secret, `${timestamp}.${body}`)) */
export function computeSignature(
  secret: string,
  timestamp: number | string,
  body: string,
): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
}

export function signWebhook(
  secret: string,
  body: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): { timestamp: number; signature: string } {
  return {
    timestamp,
    signature: `${SIGNATURE_PREFIX}${computeSignature(secret, timestamp, body)}`,
  };
}

export type VerifyArgs = {
  secret: string;
  body: string;
  timestamp: string | number | null | undefined;
  signature: string | null | undefined;
  /** Current time in unix seconds. */
  now?: number;
  toleranceSeconds?: number;
};

export function verifyWebhook({
  secret,
  body,
  timestamp,
  signature,
  now = Math.floor(Date.now() / 1000),
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
}: VerifyArgs): boolean {
  if (timestamp === null || timestamp === undefined || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(now - ts) > toleranceSeconds) return false;
  if (!signature.startsWith(SIGNATURE_PREFIX)) return false;

  const expected = Buffer.from(computeSignature(secret, ts, body), "utf8");
  const received = Buffer.from(
    signature.slice(SIGNATURE_PREFIX.length),
    "utf8",
  );
  if (expected.length !== received.length) return false;
  return timingSafeEqual(expected, received);
}
