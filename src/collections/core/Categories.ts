import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import { text } from "@/fields/contentModel";
import { publicationFields } from "@/fields/publication";
import { slugField } from "@/fields/slug";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";
import { uniqueSlugs } from "@/hooks/uniqueSlugs";
import { abortOnConflict, trackBulkEdit } from "@/hooks/uniqueErrors";

const slugs = uniqueSlugs("categories");

export const Categories: CollectionConfig = {
  slug: "categories",
  labels: { singular: "Category", plural: "Categories" },
  admin: {
    useAsTitle: "name",
    defaultColumns: ["name", "kind", "slug", "languages", "order"],
  },
  access: makeContentAccess({ write: ["super-admin", "site-admin"] }),
  hooks: {
    beforeOperation: [forcePublishedForTokens, trackBulkEdit, slugs.note],
    beforeValidate: [slugs.lock],
    beforeChange: [slugs.checkBeforeWrite],
    afterChange: [slugs.checkAfterWrite],
    afterOperation: [abortOnConflict],
  },
  fields: [
    text("name", 100, true),
    slugField({ collection: "categories", titleField: "name" }),
    {
      name: "kind",
      type: "select",
      options: ["project", "post"],
      required: true,
      admin: { condition: (data) => !data?.id },
    },
    {
      name: "order",
      type: "number",
      defaultValue: 0,
      min: 0,
      validate: (value: number | null | undefined) =>
        value == null ||
        (Number.isInteger(value) && value >= 0) ||
        "Use a non-negative whole number.",
    },
    ...publicationFields,
  ],
};
