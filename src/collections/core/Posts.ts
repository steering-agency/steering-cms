import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import { publishedAtField } from "@/fields/publishedAt";
import { seoField } from "@/fields/seo";
import { slugField } from "@/fields/slug";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { buildAdminPreview } from "@/lib/preview/adminPreview";

const revalidation = enqueueRevalidation("posts", { drafts: true });

export const Posts: CollectionConfig = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  admin: {
    useAsTitle: "title",
    defaultColumns: ["title", "slug", "_status", "publishedAt"],
    preview: buildAdminPreview("posts"),
  },
  access: makeContentAccess({ drafts: true }),
  versions: { drafts: true, maxPerDoc: 50 },
  hooks: {
    beforeOperation: [forcePublishedForTokens],
    beforeChange: [revalidation.beforeChange],
    afterChange: [revalidation.afterChange],
    afterDelete: [revalidation.afterDelete],
  },
  fields: [
    { name: "title", type: "text", localized: true, required: true },
    slugField({ collection: "posts" }),
    { name: "excerpt", type: "textarea", localized: true },
    { name: "featuredImage", type: "upload", relationTo: "media" },
    { name: "content", type: "richText", localized: true },
    seoField,
    publishedAtField,
  ],
};
