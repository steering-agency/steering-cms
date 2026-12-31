import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
import {
  identifier,
  media,
  platformLinks,
  publishRequired,
  text,
} from "@/fields/contentModel";
import { publicationFields } from "@/fields/publication";
import { contentRegistry } from "@/collections/extensions/content";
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

const revalidation = enqueueRevalidation("projects", { drafts: true });
const slugs = uniqueSlugs("projects");

/** Generic portfolio/project module (reusable by any client). */
export const Projects: CollectionConfig = {
  slug: "projects",
  labels: { singular: "Project", plural: "Projects" },
  admin: {
    group: "Extensions",
    useAsTitle: "title",
    defaultColumns: ["title", "slug", "languages", "_status"],
    preview: buildAdminPreview("projects"),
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
    slugField({ collection: "projects" }),
    slugKeyField,
    { name: "summary", type: "textarea", localized: true },
    {
      name: "category",
      type: "relationship",
      relationTo: "categories",
      custom: { ...publishRequired, categoryKind: "project" },
    },
    text("client", 200, true),
    text("period", 60),
    media("cover", "image", true),
    media("logo", "image"),
    identifier("logoArtworkKey"),
    platformLinks(8),
    {
      name: "sections",
      type: "blocks",
      blocks: contentRegistry.projectSections,
      maxRows: 40,
    },
    { name: "displayDate", type: "date", custom: publishRequired },
    {
      name: "content",
      type: "richText",
      localized: true,
      admin: { hidden: true },
    },
    {
      name: "location",
      type: "text",
      localized: true,
      admin: { hidden: true },
    },
    { name: "year", type: "number", admin: { hidden: true } },
    {
      name: "status",
      type: "select",
      defaultValue: "completed",
      enumName: "enum_projects_lifecycle",
      admin: { hidden: true },
      options: [
        { label: "Completed", value: "completed" },
        { label: "Under construction", value: "under-construction" },
        { label: "Planned", value: "planned" },
      ],
    },
    {
      name: "gallery",
      type: "upload",
      relationTo: "media",
      hasMany: true,
      admin: { hidden: true },
    },
    seoField,
    ...publicationFields,
  ],
};
