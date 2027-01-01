import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import { VERSIONS_PER_DOC } from "@/lib/versionRetention";
import {
  address,
  choice,
  media,
  PLATFORMS,
  rows,
  text,
} from "@/fields/contentModel";
import { publicationFields } from "@/fields/publication";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";

const revalidation = enqueueRevalidation("site-settings", { drafts: true });

export const SiteSettings: CollectionConfig = {
  slug: "site-settings",
  labels: { singular: "Site settings", plural: "Site settings" },
  admin: {
    useAsTitle: "siteTitle",
    defaultColumns: ["siteTitle", "languages", "_status"],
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
    { name: "siteTitle", type: "text", localized: true },
    { name: "tagline", type: "text", localized: true },
    media("defaultOgImage", "image"),
    { name: "contactEmail", type: "email" },
    { name: "contactPhone", type: "text" },
    rows("social", 12, [choice("platform", PLATFORMS), address()]),
    rows("contacts", 20, [
      choice("kind", ["email", "phone", "whatsapp", "telegram"]),
      text("label", 80),
      { name: "value", type: "text" },
      address(),
    ]),
    ...publicationFields,
  ],
};
