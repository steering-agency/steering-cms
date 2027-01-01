import {
  ValidationError,
  type CollectionBeforeChangeHook,
  type CollectionConfig,
  type TextFieldSingleValidation,
} from "payload";
import { authorField } from "@/fields/publication";
import { VERSIONS_PER_DOC } from "@/lib/versionRetention";
import { makeContentAccess } from "@/access/content";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { extractID } from "@/lib/extractID";
import { trimSpaces, validateLink } from "@/lib/linkPolicy";
import { LOCALE_CODES } from "@/lib/locales";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";
import {
  REDIRECT_TAKEN,
  abortOnConflict,
  claimInBulkEdit,
  trackBulkEdit,
  uniqueIndexError,
} from "@/hooks/uniqueErrors";
import { siteID, siteLock } from "@/hooks/uniqueSlugs";

const revalidation = enqueueRevalidation("redirects", { drafts: false });

/** The validator looks at stored redirects; this covers one bulk edit's own. */
const claimPath: CollectionBeforeChangeHook = ({ data, originalDoc, req }) => {
  const id = originalDoc?.id as number | undefined;
  const site = siteID(data.site ?? originalDoc?.site);
  const from = data.from ?? originalDoc?.from;
  if (id === undefined || site === null) return data;
  if (!claimInBulkEdit(req, [`redirects:${site}:${from}`], id)) {
    throw new ValidationError({
      collection: "redirects",
      id,
      errors: [{ path: "from", message: REDIRECT_TAKEN }],
    });
  }
  return data;
};

export const Redirects: CollectionConfig = {
  slug: "redirects",
  labels: { singular: "Redirect", plural: "Redirects" },
  admin: { useAsTitle: "from", defaultColumns: ["from", "to", "type"] },
  access: makeContentAccess({ write: ["super-admin", "site-admin"] }),
  versions: { maxPerDoc: VERSIONS_PER_DOC },
  indexes: [{ fields: ["site", "from"], unique: true }],
  hooks: {
    // Without it, a redirect created during a bulk edit fails the edit on the
    // unique index instead of being refused for its one document.
    beforeValidate: [siteLock("redirects")],
    beforeChange: [claimPath],
    afterChange: [revalidation.afterChange],
    afterDelete: [revalidation.afterDelete],
    beforeOperation: [forcePublishedForTokens, trackBulkEdit],
    afterOperation: [abortOnConflict],
    afterError: [uniqueIndexError],
  },
  fields: [
    {
      name: "source",
      type: "select",
      options: ["manual"],
      defaultValue: "manual",
      admin: { readOnly: true },
      access: { create: () => false, update: () => false },
    },
    authorField,
    {
      name: "from",
      type: "text",
      required: true,
      index: true,
      validate: (async (value, { req, id, data }) => {
        if (!value || !value.startsWith("/"))
          return "Must be a path starting with /.";
        const siteId = extractID(
          (data as { site?: unknown } | undefined)?.site,
        );
        if (siteId === null) return true;
        const and: Record<string, unknown>[] = [
          { from: { equals: value } },
          { site: { equals: siteId } },
        ];
        if (id !== undefined && id !== null)
          and.push({ id: { not_equals: id } });
        const existing = await req.payload.find({
          collection: "redirects",
          where: { and } as never,
          depth: 0,
          limit: 1,
          req,
          overrideAccess: true,
        });
        return existing.totalDocs > 0 ? REDIRECT_TAKEN : true;
      }) satisfies TextFieldSingleValidation,
    },
    {
      name: "to",
      type: "text",
      required: true,
      validate: (value: string | null | undefined) => validateLink(value),
      hooks: { beforeValidate: [({ value }) => trimSpaces(value)] },
    },
    {
      name: "type",
      type: "select",
      required: true,
      defaultValue: "301",
      options: [
        { label: "301 (permanent)", value: "301" },
        { label: "302 (temporary)", value: "302" },
      ],
    },
    {
      name: "locale",
      type: "select",
      options: LOCALE_CODES.map((code) => ({ label: code, value: code })),
    },
  ],
};
