import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import { publishedAtField } from "@/fields/publishedAt";
import { ARTICLE, articleEditor } from "@/fields/richText";
import { seoField } from "@/fields/seo";
import { slugField, slugKeyField } from "@/fields/slug";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";
import {
  abortOnConflict,
  trackBulkEdit,
  uniqueIndexError,
} from "@/hooks/uniqueErrors";
import { uniqueSlugs } from "@/hooks/uniqueSlugs";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { buildAdminPreview } from "@/lib/preview/adminPreview";
import { VERSIONS_PER_DOC } from "@/lib/versionRetention";

const revalidation = enqueueRevalidation("posts", { drafts: true });
const slugs = uniqueSlugs("posts");

export const Posts: CollectionConfig = {
  slug: "posts",
  labels: { singular: "Post", plural: "Posts" },
  admin: {
    useAsTitle: "title",
    defaultColumns: ["title", "slug", "_status", "publishedAt"],
    preview: buildAdminPreview("posts"),
  },
  access: makeContentAccess({ drafts: true }),
  versions: { drafts: true, maxPerDoc: VERSIONS_PER_DOC },
  hooks: {
    beforeOperation: [forcePublishedForTokens, trackBulkEdit, slugs.note],
    beforeValidate: [slugs.lock],
    beforeChange: [slugs.checkBeforeWrite, revalidation.beforeChange],
    afterChange: [slugs.checkAfterWrite, revalidation.afterChange],
    afterDelete: [revalidation.afterDelete],
    afterOperation: [abortOnConflict],
    afterError: [uniqueIndexError],
  },
  fields: [
    { name: "title", type: "text", localized: true, required: true },
    slugField({ collection: "posts" }),
    slugKeyField,
    { name: "excerpt", type: "textarea", localized: true },
    { name: "featuredImage", type: "upload", relationTo: "media" },
    {
      name: "content",
      type: "richText",
      localized: true,
      editor: articleEditor,
      custom: ARTICLE,
    },
    seoField,
    publishedAtField,
  ],
};
