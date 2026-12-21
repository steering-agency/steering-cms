import { createHmac, timingSafeEqual } from "node:crypto";

export type PreviewClaims = {
  v: 1;
  site: string;
  collection: string;
  id: number | string;
  slug: string | null;
  locale: string | null;
  exp: number;
};

const b64u = (input: Buffer | string): string =>
  Buffer.from(input).toString("base64url");

const sign = (secret: string, payloadPart: string): string =>
  b64u(createHmac("sha256", secret).update(payloadPart).digest());

export function createPreviewToken(
  claims: PreviewClaims,
  secret: string,
): string {
  const payloadPart = b64u(JSON.stringify(claims));
  return `${payloadPart}.${sign(secret, payloadPart)}`;
}

/** Decode claims WITHOUT verifying. Only use to find which site to verify against. */
export function decodePreviewClaims(token: string): PreviewClaims | null {
  const [payloadPart] = token.split(".");
  if (!payloadPart) return null;
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(payloadPart, "base64url").toString("utf8"),
    );
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as PreviewClaims;
  } catch {
    return null;
  }
}

export function verifyPreviewToken(
  token: string,
  secret: string,
  now: number = Math.floor(Date.now() / 1000),
): PreviewClaims | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadPart, sigPart] = parts as [string, string];

  const expected = Buffer.from(sign(secret, payloadPart), "utf8");
  const received = Buffer.from(sigPart, "utf8");
  if (expected.length !== received.length) return null;
  if (!timingSafeEqual(expected, received)) return null;

  const claims = decodePreviewClaims(token);
  if (!claims || claims.v !== 1) return null;
  if (typeof claims.exp !== "number" || claims.exp <= now) return null;
  return claims;
}
