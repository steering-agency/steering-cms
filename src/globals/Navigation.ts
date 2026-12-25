import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import { linkFields } from "@/fields/link";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";

const revalidation = enqueueRevalidation("navigation", { drafts: false });

export const Navigation: CollectionConfig = {
  slug: "navigation",
  labels: { singular: "Navigation", plural: "Navigation" },
  access: makeContentAccess({ write: ["super-admin", "site-admin"] }),
  hooks: {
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
        {
          name: "children",
          type: "array",
          fields: linkFields,
        },
      ],
    },
  ],
};
