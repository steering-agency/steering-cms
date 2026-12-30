/**
 * What a rich-text value may hold. The editor only offers this much; the server
 * enforces it, because the API accepts any JSON.
 */
import { LINK_RULE, trimSpaces, validateLink } from "@/lib/linkPolicy";
import { SITE_CONTENT } from "@/lib/siteOwned";

/** Collections a link inside rich text may point at. */
export const LINKABLE_COLLECTIONS = SITE_CONTENT.filter(
  (slug) => slug === "pages" || slug === "posts" || slug === "projects",
);

const LINK_TYPES = new Set(["link", "autolink"]);

/** Node types of the restricted editor of pages and posts. */
const ARTICLE_TYPES = new Set([
  "root",
  "paragraph",
  "text",
  "linebreak",
  "tab",
  "heading",
  "list",
  "listitem",
  "quote",
  "link",
  "autolink",
]);

/** Bold (1) and italic (2), of the text format bits. */
const TEXT_FORMATS = 3;

type Node = Record<string, unknown>;

const isObject = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class RichTextRefusal extends Error {}

const unsafeLink = () => new RichTextRefusal(`Unsafe link. ${LINK_RULE}`);

const notAllowed = (what: string) =>
  new RichTextRefusal(`Not allowed here: ${what}.`);

function checkLink(node: Node): Node {
  // A link keeps its address in `fields`; one anywhere else is checked too.
  if (node.url !== undefined && validateLink(node.url) !== true) {
    throw unsafeLink();
  }
  if (!isObject(node.fields)) throw unsafeLink();
  const fields: Node = { ...node.fields };
  const url = trimSpaces(fields.url);
  if (fields.linkType === "internal") {
    const target = fields.doc as { relationTo?: unknown } | null | undefined;
    if (
      !(LINKABLE_COLLECTIONS as readonly unknown[]).includes(target?.relationTo)
    ) {
      throw notAllowed("an internal link to this kind of record");
    }
    // Unused on an internal link, but still returned by the API.
    if (url && validateLink(url) !== true) delete fields.url;
  } else {
    if (validateLink(url) !== true) throw unsafeLink();
    fields.url = url;
  }
  return { ...node, fields };
}

/** What a value holds beyond what the restricted editor offers. */
type Legacy = {
  bits: number;
  aligned: boolean;
  indented: boolean;
  styles: Set<string>;
  /** Headings of level 1, 4, 5 and 6, counted by tag. */
  headings: Map<string, number>;
};

const OTHER_HEADING = /^h[1456]$/;

const mayBeIndented = (node: Node) =>
  // A nested list item is indented by its depth.
  node.type === "listitem" || node.type === "list";

function legacyOf(value: unknown): Legacy {
  const found: Legacy = {
    bits: 0,
    aligned: false,
    indented: false,
    styles: new Set(),
    headings: new Map(),
  };
  const visit = (node: unknown): void => {
    if (!isObject(node)) return;
    const tag = node.type === "heading" ? String(node.tag) : "";
    if (OTHER_HEADING.test(tag)) {
      found.headings.set(tag, (found.headings.get(tag) ?? 0) + 1);
    }
    for (const bits of [node.format, node.textFormat]) {
      if (typeof bits === "number") found.bits |= bits;
    }
    for (const style of [node.style, node.textStyle]) {
      if (typeof style === "string" && style !== "") found.styles.add(style);
    }
    if (typeof node.format === "string" && node.format !== "") {
      found.aligned = true;
    }
    if (node.indent && !mayBeIndented(node)) found.indented = true;
    if (Array.isArray(node.children)) node.children.forEach(visit);
  };
  visit(isObject(value) ? value.root : undefined);
  return found;
}

/**
 * Removes formatting the restricted editor does not offer, unless the document
 * already holds that kind of formatting: stored content is never altered by a
 * save.
 */
function plain(node: Node, stored: Legacy): Node {
  const next = { ...node };
  const bits = TEXT_FORMATS | stored.bits;
  if (typeof next.format === "number") next.format &= bits;
  if (typeof next.textFormat === "number") next.textFormat &= bits;
  // Alignment. Text nodes use a number here, elements a word.
  if (typeof next.format === "string" && !stored.aligned) next.format = "";
  for (const key of ["style", "textStyle"]) {
    const style = next[key];
    if (typeof style === "string" && !stored.styles.has(style)) next[key] = "";
  }
  if (next.indent && !mayBeIndented(next) && !stored.indented) next.indent = 0;
  return next;
}

/**
 * Levels 2 and 3, or one of the other headings the stored value holds: a save
 * keeps those and never adds to their number.
 */
function checkHeading(tag: unknown, kept: Legacy): void {
  if (tag === "h2" || tag === "h3") return;
  const level = typeof tag === "string" && OTHER_HEADING.test(tag) ? tag : null;
  const left = level ? (kept.headings.get(level) ?? 0) : 0;
  if (level && left > 0) {
    kept.headings.set(level, left - 1);
    return;
  }
  throw notAllowed(
    "headings other than level 2 and 3" +
      (level ? `. Change the level ${level[1]} heading to Heading 2 or 3` : ""),
  );
}

function checkNode(value: unknown, kept: Legacy | null): Node {
  if (!isObject(value) || typeof value.type !== "string") {
    throw notAllowed("content that is not rich text");
  }
  let node: Node = value;
  if (kept) {
    const type = value.type;
    if (!ARTICLE_TYPES.has(type)) throw notAllowed(type);
    if (type === "heading") checkHeading(node.tag, kept);
    if (type === "list" && node.listType === "check") {
      throw notAllowed("check lists");
    }
    node = plain(node, kept);
  }
  if (LINK_TYPES.has(node.type as string)) node = checkLink(node);
  if (node.children === undefined) return node;
  if (!Array.isArray(node.children)) {
    throw notAllowed("content that is not rich text");
  }
  return {
    ...node,
    children: node.children.map((child) => checkNode(child, kept)),
  };
}

/**
 * The value to store, or a `RichTextRefusal`. Links are checked everywhere.
 * With `article`, only the restricted editor's content is accepted: other
 * blocks and heading levels are refused, and formatting it does not offer is
 * removed. What `stored` already holds may stay: those kinds of formatting, and
 * headings of other levels, but no more of them. `stored` is the value being
 * replaced, or for a restore or duplicate the one being copied.
 */
export function checkRichText(
  value: unknown,
  { article, stored }: { article: boolean; stored?: unknown },
): unknown {
  if (value === null || value === undefined) return value;
  if (!isObject(value) || !isObject(value.root)) {
    throw notAllowed("content that is not rich text");
  }
  const kept = article ? legacyOf(stored) : null;
  return { ...value, root: checkNode(value.root, kept) };
}
