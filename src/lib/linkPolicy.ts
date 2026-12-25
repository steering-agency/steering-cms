/**
 * Policy for links that frontends render: redirect targets, navigation, footer
 * and social URLs. A link is a path on the same site, or an absolute http,
 * https, mailto or tel URL. Navigation and footer links may also point within
 * the current page.
 */

const ALLOWED = /^(https?:\/\/|mailto:|tel:)/i;

const ABSOLUTE = "an http://, https://, mailto: or tel: link";

export const LINK_RULE = `Use a path starting with a single /, or ${ABSOLUTE}.`;

export const IN_PAGE_LINK_RULE = `Use a path starting with a single /, a #fragment, a ?query, or ${ABSOLUTE}.`;

/**
 * Removes ordinary spaces from both ends, and nothing else. Tabs, newlines and
 * other whitespace stay, so that validation refuses them.
 */
export function trimSpaces<T>(value: T): T | string {
  if (typeof value !== "string") return value;
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === " ") start += 1;
  while (end > start && value[end - 1] === " ") end -= 1;
  return value.slice(start, end);
}

export function validateLink(
  value: unknown,
  { inPage = false }: { inPage?: boolean } = {},
): true | string {
  const rule = inPage ? IN_PAGE_LINK_RULE : LINK_RULE;
  const link = trimSpaces(value);
  if (typeof link !== "string" || link === "") return rule;
  // Browsers drop tabs and newlines and read a backslash as a slash, so both
  // can turn a harmless-looking path into another host.
  if (/[\p{Cc}\\]/u.test(link) || link !== link.trim()) return rule;
  if (link.startsWith("/")) return link.startsWith("//") ? rule : true;
  if (inPage && (link.startsWith("#") || link.startsWith("?"))) return true;
  if (!ALLOWED.test(link) || !URL.canParse(link)) return rule;
  const url = new URL(link);
  return url.username || url.password ? rule : true;
}
