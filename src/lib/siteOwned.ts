/** Collections whose records are content of one site. */
export const SITE_CONTENT = [
  "pages",
  "posts",
  "projects",
  "media",
  "categories",
  "redirects",
  "site-settings",
  "navigation",
  "footer",
] as const;

/**
 * Every collection with a `site` field. A site is not deleted while any of
 * them holds a record of it; a test fails when one is missing here.
 */
export const SITE_OWNED = [...SITE_CONTENT, "api-tokens"] as const;
