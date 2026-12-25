import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import { linkFields } from "@/fields/link";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";

const revalidation = enqueueRevalidation("footer", { drafts: false });

export const Footer: CollectionConfig = {
  slug: "footer",
  labels: { singular: "Footer", plural: "Footer" },
  access: makeContentAccess({ write: ["super-admin", "site-admin"] }),
  hooks: {
    afterChange: [revalidation.afterChange],
    afterDelete: [revalidation.afterDelete],
    beforeOperation: [forcePublishedForTokens],
  },
  fields: [
    {
      name: "columns",
      type: "array",
      fields: [
        { name: "title", type: "text", localized: true, required: true },
        {
          name: "links",
          type: "array",
          fields: linkFields,
        },
      ],
    },
    { name: "copyright", type: "text", localized: true },
  ],
};
