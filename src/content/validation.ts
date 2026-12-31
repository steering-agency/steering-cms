import type { CollectionSlug, FlattenedField, Payload } from "payload";
import { blockIssues, type ContentIssue } from "@/blocks/validation";
import { externalAddress, sitePath } from "@/fields/contentLink";
import { validateLink } from "@/lib/linkPolicy";
import type { LocaleCode } from "@/lib/locales";
import { pageIssue } from "@/templates/validation";
import { localized, walkContent } from "./fields";
import { hasValue, items, object, type ContentData } from "./values";
import {
  installationSupport,
  supportIssue,
  type WebsiteSupport,
} from "./websiteSupport";

const linkContainer = /(?:^|\.)(?:button|items\.\d+|children\.\d+|links\.\d+)$/;

/** An empty optional button carries no label or destination. */
function buttonPresent(data: ContentData): boolean {
  return (
    ["type", "reference", "url", "path"].some((key) => hasValue(data[key])) ||
    Object.values(object(data.label)).some(hasValue) ||
    data.newTab === true
  );
}

function valueIssues(
  field: FlattenedField,
  value: unknown,
  path: string,
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  if (
    (("required" in field && field.required) ||
      field.custom?.publishRequired) &&
    !hasValue(value)
  ) {
    issues.push({ path, message: "Enter a value." });
  }
  if (
    typeof value === "string" &&
    "maxLength" in field &&
    field.maxLength &&
    value.length > field.maxLength
  ) {
    issues.push({
      path,
      message: `Use at most ${field.maxLength} characters.`,
    });
  }
  const max = "maxRows" in field ? field.maxRows : undefined;
  const min = field.custom?.publishMinRows;
  const count = items(value).length;
  if (
    (typeof max === "number" && count > max) ||
    (typeof min === "number" && count < min)
  ) {
    issues.push({
      path,
      message: `Use between ${min ?? 0} and ${max ?? "the allowed number of"} rows.`,
    });
  }
  if (
    field.type === "select" &&
    field.hasMany !== true &&
    hasValue(value) &&
    !field.options.some((option) =>
      typeof option === "string" ? option === value : option.value === value,
    )
  ) {
    issues.push({ path, message: "Choose an available option." });
  }
  return issues;
}

function linkIssue(data: ContentData): string | undefined {
  if (data.type === "internal" && hasValue(data.reference)) return;
  if (data.type === "path" && sitePath(data.path)) return;
  if (data.type === "external" && externalAddress(data.url)) return;
  return "Choose a destination for this link.";
}

/** B2's limits are the installation defaults until a website inventory is available. */
export function navigationIssues(
  collection: string,
  doc: ContentData,
  support: WebsiteSupport,
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const limits = support.limits;
  if (collection === "navigation") {
    const menus = items(doc.items).map(object);
    if (!menus.some((row) => row.visible !== false)) {
      issues.push({ path: "items", message: "Show at least one menu link." });
    }
    const check = (
      rows: ContentData[],
      level: number,
      path: string,
    ): number => {
      if (rows.length === 0) return 0;
      if (level > limits.menuLevels)
        issues.push({
          path,
          message: `Use at most ${limits.menuLevels} menu levels.`,
        });
      return (
        rows.length +
        rows.reduce(
          (count, row, index) =>
            count +
            check(
              items(row.children).map(object),
              level + 1,
              `${path}.${index}.children`,
            ),
          0,
        )
      );
    };
    if (check(menus, 1, "items") > limits.menuLinks) {
      issues.push({
        path: "items",
        message: `Use at most ${limits.menuLinks} menu links.`,
      });
    }
  }
  if (collection === "footer") {
    const columns = items(doc.columns).map(object);
    if (columns.length > limits.footerColumns) {
      issues.push({
        path: "columns",
        message: `Use at most ${limits.footerColumns} footer columns.`,
      });
    }
    if (
      columns.reduce((count, col) => count + items(col.links).length, 0) >
      limits.footerLinks
    ) {
      issues.push({
        path: "columns",
        message: `Use at most ${limits.footerLinks} footer links.`,
      });
    }
  }
  return issues;
}

/** Checks an all-locales database row. Draft checks allow incomplete fields. */
export function contentIssues(
  payload: Payload,
  collection: string,
  doc: ContentData,
  locale: LocaleCode,
  {
    draft = false,
    support = installationSupport,
  }: { draft?: boolean; support?: WebsiteSupport } = {},
): ContentIssue[] {
  const fields =
    payload.collections[collection as CollectionSlug]!.config.flattenedFields;
  const issues: ContentIssue[] = [];
  const rowIDs = new Set<string>();
  if (!draft) {
    if (collection === "pages") {
      const issue = pageIssue(doc);
      if (issue) issues.push({ path: "blocks", message: issue });
    }
    if (
      collection === "projects" &&
      hasValue(doc.logo) &&
      hasValue(doc.logoArtworkKey)
    ) {
      issues.push({
        path: "logo",
        message: "Choose a logo image or an artwork key.",
      });
    }
    if (collection === "site-settings") {
      for (const [index, value] of items(doc.contacts).entries()) {
        const contact = object(value);
        if (
          ["email", "phone"].includes(String(contact.kind)) &&
          !hasValue(contact.value)
        ) {
          issues.push({
            path: `contacts.${index}.value`,
            message: "Enter a contact value.",
          });
        }
      }
    }
    issues.push(...navigationIssues(collection, doc, support));
  }
  walkContent(payload, fields, doc, {
    field: ({ field, value, data, path }) => {
      const parent = path.slice(0, -(field.name.length + 1));
      const checked = localized(field) ? object(value)[locale] : value;
      const identifier = supportIssue(
        field.name,
        path,
        checked,
        draft ? undefined : support,
      );
      if (identifier) issues.push(identifier);
      if (draft || (parent.endsWith("button") && !buttonPresent(data))) return;

      issues.push(...valueIssues(field, checked, path));
      if (
        field.name === "type" &&
        (linkContainer.test(parent) || parent === "button")
      ) {
        const failure = linkIssue(data);
        if (failure) issues.push({ path, message: failure });
      }
      if (
        field.name === "url" &&
        field.custom?.publishRequired &&
        hasValue(checked) &&
        validateLink(checked) !== true
      ) {
        issues.push({ path, message: "Enter a safe link." });
      }
    },
    row: ({ value, path, block }) => {
      const id = String(value.id ?? "");
      if (!id || rowIDs.has(id))
        issues.push({ path, message: "Every row needs its own stable ID." });
      rowIDs.add(id);
      if (!draft && block) {
        const supported = supportIssue("blockType", path, block.slug, support);
        if (supported) issues.push(supported);
        issues.push(
          ...blockIssues(value, locale).map((issue) => ({
            ...issue,
            path: `${path}.${issue.path}`,
          })),
        );
      }
    },
  });
  return issues;
}
