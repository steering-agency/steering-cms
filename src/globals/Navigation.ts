import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import { linkFields } from "@/fields/link";
import { publicationFields } from "@/fields/publication";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";
import { VERSIONS_PER_DOC } from "@/lib/versionRetention";

const revalidation = enqueueRevalidation("navigation", { drafts: true });

export const Navigation: CollectionConfig = {
  slug: "navigation",
  labels: { singular: "Navigation", plural: "Navigation" },
  admin: {
    defaultColumns: ["site", "languages", "_status"],
  },
  access: makeContentAccess({
    drafts: true,
    write: ["super-admin", "site-admin"],
  }),
  versions: { drafts: true, maxPerDoc: VERSIONS_PER_DOC },
  hooks: {
    beforeChange: [revalidation.beforeChange],
    afterChange: [revalidation.afterChange],
    afterDelete: [revalidation.afterDelete],
    beforeOperation: [forcePublishedForTokens],
  },
  fields: [
    {
      name: "items",
      type: "array",
      fields: [
        ...linkFields,
        { name: "children", type: "array", fields: linkFields },
      ],
    },
    ...publicationFields,
  ],
};
