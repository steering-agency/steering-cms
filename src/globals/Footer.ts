import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import { text } from "@/fields/contentModel";
import { linkFields } from "@/fields/link";
import { publicationFields } from "@/fields/publication";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";
import { VERSIONS_PER_DOC } from "@/lib/versionRetention";

const revalidation = enqueueRevalidation("footer", { drafts: true });

export const Footer: CollectionConfig = {
  slug: "footer",
  labels: { singular: "Footer", plural: "Footer" },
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
      name: "columns",
      type: "array",
      fields: [
        text("title", 200),
        { name: "links", type: "array", fields: linkFields },
      ],
    },
    { name: "copyright", type: "textarea", localized: true, maxLength: 300 },
    ...publicationFields,
  ],
};
