/**
 * Policy for links that frontends render: redirect targets, navigation, footer
 * and social URLs. A link is a path on the same site, or an absolute https,
 * mailto or tel URL.
 */

const ALLOWED = /^(https:\/\/|mailto:|tel:)/i;

export const LINK_RULE =
  "Use a path starting with a single /, or an https://, mailto: or tel: link.";

export function validateLink(value: unknown): true | string {
  if (typeof value !== "string" || value === "") return LINK_RULE;
  // Browsers drop tabs and newlines and read a backslash as a slash, so both
  // can turn a harmless-looking path into another host.
  if (/[\p{Cc}\\]/u.test(value) || value !== value.trim()) return LINK_RULE;
  if (value.startsWith("/")) {
    return value.startsWith("//") ? LINK_RULE : true;
  }
  if (!ALLOWED.test(value) || !URL.canParse(value)) return LINK_RULE;
  const url = new URL(value);
  return url.username || url.password ? LINK_RULE : true;
}
