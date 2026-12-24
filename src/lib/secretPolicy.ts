export const MIN_SECRET_LENGTH = 32;
const MIN_DISTINCT_CHARACTERS = 10;

/**
 * Strength floor for manually entered site secrets. Generated secrets
 * (32 random bytes, base64url) and `openssl rand -hex 32` both pass.
 */
export function validateSiteSecret(value: unknown): true | string {
  if (typeof value !== "string" || value.length < MIN_SECRET_LENGTH) {
    return `Must be at least ${MIN_SECRET_LENGTH} characters.`;
  }
  if (/\s/.test(value)) return "Must not contain whitespace.";
  if (new Set(value).size < MIN_DISTINCT_CHARACTERS) {
    return `Must use at least ${MIN_DISTINCT_CHARACTERS} different characters.`;
  }
  return true;
}
