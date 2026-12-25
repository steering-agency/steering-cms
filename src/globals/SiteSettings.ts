import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { trimSpaces, validateLink } from "@/lib/linkPolicy";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";

const revalidation = enqueueRevalidation("site-settings", { drafts: false });

export const SiteSettings: CollectionConfig = {
  slug: "site-settings",
  labels: { singular: "Site settings", plural: "Site settings" },
  admin: { useAsTitle: "siteTitle" },
  access: makeContentAccess({ write: ["super-admin", "site-admin"] }),
  hooks: {
    afterChange: [revalidation.afterChange],
    afterDelete: [revalidation.afterDelete],
    beforeOperation: [forcePublishedForTokens],
  },
  fields: [
    { name: "siteTitle", type: "text", localized: true },
    { name: "tagline", type: "text", localized: true },
    { name: "defaultOgImage", type: "upload", relationTo: "media" },
    { name: "contactEmail", type: "email" },
    { name: "contactPhone", type: "text" },
    {
      name: "social",
      type: "array",
      fields: [
        {
          name: "platform",
          type: "select",
          required: true,
          options: [
            { label: "LinkedIn", value: "linkedin" },
            { label: "Instagram", value: "instagram" },
            { label: "X", value: "x" },
            { label: "Facebook", value: "facebook" },
            { label: "YouTube", value: "youtube" },
            { label: "Telegram", value: "telegram" },
            { label: "Website", value: "website" },
          ],
        },
        {
          name: "url",
          type: "text",
          required: true,
          validate: (value: string | null | undefined) => validateLink(value),
          hooks: { beforeValidate: [({ value }) => trimSpaces(value)] },
        },
      ],
    },
  ],
};
