import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import {
  address,
  media,
  publishRequired,
  rows,
  text,
} from "@/fields/contentModel";
import { publicationFields } from "@/fields/publication";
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
    defaultColumns: ["title", "slug", "languages", "_status", "publishedAt"],
    preview: buildAdminPreview("posts"),
  },
  access: makeContentAccess({
    drafts: true,
    remove: ["super-admin", "site-admin", "site-editor"],
  }),
  trash: true,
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
    {
      name: "title",
      type: "text",
      localized: true,
      required: true,
      maxLength: 200,
    },
    {
      name: "category",
      type: "relationship",
      relationTo: "categories",
      custom: { ...publishRequired, categoryKind: "post" },
    },
    rows("resources", 20, [text("label", 120, true), address()]),
    slugField({ collection: "posts" }),
    slugKeyField,
    { name: "excerpt", type: "textarea", localized: true },
    media("featuredImage", "image"),
    {
      name: "content",
      type: "richText",
      localized: true,
      editor: articleEditor,
      custom: ARTICLE,
    },
    seoField,
    publishedAtField,
    ...publicationFields,
  ],
};
