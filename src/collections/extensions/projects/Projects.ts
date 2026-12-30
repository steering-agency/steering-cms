import type { CollectionConfig } from "payload";
import { makeContentAccess } from "@/access/content";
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
    defaultColumns: ["title", "slug", "status", "_status"],
    preview: buildAdminPreview("projects"),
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
    slugField({ collection: "projects" }),
    slugKeyField,
    { name: "summary", type: "textarea", localized: true, required: true },
    { name: "content", type: "richText", localized: true },
    { name: "location", type: "text", localized: true },
    { name: "year", type: "number" },
    {
      name: "status",
      type: "select",
      defaultValue: "completed",
      enumName: "enum_projects_lifecycle",
      options: [
        { label: "Completed", value: "completed" },
        { label: "Under construction", value: "under-construction" },
        { label: "Planned", value: "planned" },
      ],
    },
    { name: "gallery", type: "upload", relationTo: "media", hasMany: true },
    seoField,
  ],
};
