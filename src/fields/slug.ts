import type { Field, TextFieldSingleValidation } from "payload";
import {
  siteID,
  slugTaken,
  slugTakenMessage,
  type SlugCollection,
} from "@/hooks/uniqueSlugs";
import { isLocaleCode } from "@/lib/locales";

/** One suffix per duplication, shared by every language of the copy. */
const copySuffixes = new WeakMap<object, string>();

/**
 * `<site>:<slug>` while the document is published, written by a database
 * trigger and unique per language. Whatever the application stores is replaced.
 */
export const slugKeyField: Field = {
  name: "slugKey",
  type: "text",
  localized: true,
  unique: true,
  hidden: true,
  access: {
    create: () => false,
    read: () => false,
    update: () => false,
  },
  hooks: { beforeDuplicate: [() => undefined] },
};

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
 * Localized, per-site unique, Latin ASCII slug.
 * Filled from `title` when empty.
 */
export function slugField(options: { collection: SlugCollection }): Field {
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
      beforeDuplicate: [
        ({ value, data }) => {
          if (typeof value !== "string" || value === "" || !data) return value;
          const suffix =
            copySuffixes.get(data) ?? crypto.randomUUID().slice(0, 4);
          copySuffixes.set(data, suffix);
          return `${value}-copy-${suffix}`;
        },
      ],
    },
    validate: (async (value, { req, id, data }) => {
      if (!value || !SLUG_PATTERN.test(value)) {
        return "Enter a Latin slug: lowercase letters, digits and hyphens only.";
      }
      const site = siteID((data as { site?: unknown } | undefined)?.site);
      if (site === null) return true;
      const locale = isLocaleCode(req.locale) ? req.locale : "fa";
      const claim = { site, locale, slug: value };
      return (await slugTaken(req, options.collection, claim, id))
        ? slugTakenMessage(locale)
        : true;
    }) satisfies TextFieldSingleValidation,
  };
}
