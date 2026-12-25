import type { CollectionConfig, TextFieldSingleValidation } from "payload";
import { makeContentAccess } from "@/access/content";
import { enqueueRevalidation } from "@/hooks/enqueueRevalidation";
import { extractID } from "@/lib/extractID";
import { trimSpaces, validateLink } from "@/lib/linkPolicy";
import { LOCALE_CODES } from "@/lib/locales";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";

const revalidation = enqueueRevalidation("redirects", { drafts: false });

export const Redirects: CollectionConfig = {
  slug: "redirects",
  labels: { singular: "Redirect", plural: "Redirects" },
  admin: { useAsTitle: "from", defaultColumns: ["from", "to", "type"] },
  access: makeContentAccess({ write: ["super-admin", "site-admin"] }),
  hooks: {
    afterChange: [revalidation.afterChange],
    afterDelete: [revalidation.afterDelete],
    beforeOperation: [forcePublishedForTokens],
  },
  fields: [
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
        return existing.totalDocs > 0
          ? "A redirect from this path already exists."
          : true;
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
