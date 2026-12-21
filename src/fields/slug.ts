import type { Field, TextFieldSingleValidation } from "payload";
import { extractID } from "@/lib/extractID";

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Lowercase Latin ASCII slug. Non-ASCII characters are stripped. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x00-\x7F]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Localized, per-site unique, Latin ASCII slug (Diplomat ADR-012).
 * Filled from `title` when empty.
 */
export function slugField(options: { collection: string }): Field {
  return {
    name: "slug",
    type: "text",
    localized: true,
    index: true,
    required: true,
    admin: {
      position: "sidebar",
      description:
        "Lowercase Latin letters, digits and hyphens. Generated from the title when empty.",
    },
    hooks: {
      beforeValidate: [
        ({ value, siblingData }) => {
          if (typeof value === "string" && value.trim() !== "") {
            return value.trim();
          }
          const title = (siblingData as { title?: unknown } | undefined)?.title;
          if (typeof title === "string" && title.trim() !== "") {
            return slugify(title);
          }
          return value;
        },
      ],
    },
    validate: (async (value, { req, id, data }) => {
      if (!value || !SLUG_PATTERN.test(value)) {
        return "Enter a Latin slug: lowercase letters, digits and hyphens only.";
      }
      const siteId = extractID((data as { site?: unknown } | undefined)?.site);
      if (siteId === null) return true;
      const and: Record<string, unknown>[] = [
        { slug: { equals: value } },
        { site: { equals: siteId } },
      ];
      if (id !== undefined && id !== null) {
        and.push({ id: { not_equals: id } });
      }
      const existing = await req.payload.find({
        collection: options.collection as never,
        where: { and } as never,
        locale: req.locale as never,
        depth: 0,
        limit: 1,
        req,
        overrideAccess: true,
      });
      return existing.totalDocs > 0
        ? "This slug is already used by another document of this site."
        : true;
    }) satisfies TextFieldSingleValidation,
  };
}
