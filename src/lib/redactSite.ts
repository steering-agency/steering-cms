export const RESTRICTED_SITE_KEYS = [
  "revalidateUrl",
  "revalidateSecret",
  "previewUrl",
  "previewSecret",
] as const;

/**
 * Defence in depth: deep-delete the restricted Site keys anywhere in a value.
 * Returns a new structure; the input is not mutated.
 */
export function stripRestrictedSiteFields<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripRestrictedSiteFields(item)) as T;
  }
  if (value && typeof value === "object") {
    if (value instanceof Date) return value;
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if ((RESTRICTED_SITE_KEYS as readonly string[]).includes(key)) continue;
      out[key] = stripRestrictedSiteFields(v);
    }
    return out as T;
  }
  return value;
}
