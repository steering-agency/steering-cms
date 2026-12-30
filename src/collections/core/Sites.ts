import { randomBytes } from "node:crypto";
import type { CollectionConfig, Field } from "payload";
import { APIError } from "payload";
import { tokenSiteIsActive } from "@/access/content";
import { isSiteAdmin, isSuperAdmin, type AccessUser } from "@/access/roles";
import { superAdminField } from "@/access/superAdminField";
import { tokenSiteId } from "@/access/siteScope";
import { isApiToken, isInactive, isUser } from "@/access/roles";
import { env } from "@/env";
import { validateSiteSecret } from "@/lib/secretPolicy";
import { validateOutboundUrl } from "@/lib/urlPolicy";
import { LOCALE_CODES } from "@/lib/locales";
import { forcePublishedForTokens } from "@/hooks/forcePublishedForTokens";
import { refuseUsedSiteDelete } from "@/hooks/refuseUsedSiteDelete";

const generateSecret = () => randomBytes(32).toString("base64url");

const restrictedAccess = {
  read: superAdminField,
  create: superAdminField,
  update: superAdminField,
};

/** name / locales / defaultLocale are editable by site-admins; the rest is super-admin only. */
const superAdminUpdateOnly = { update: superAdminField };

const secretField = (name: string, description: string): Field => ({
  name,
  type: "text",
  access: restrictedAccess,
  admin: {
    description: `${description} Generated automatically; clear the field and save to rotate it. A manual value needs at least 32 characters.`,
    condition: (_data, _sibling, { user }) => isSuperAdmin(user as AccessUser),
  },
});

const urlField = (name: string, description: string): Field => ({
  name,
  type: "text",
  access: restrictedAccess,
  admin: {
    description,
    condition: (_data, _sibling, { user }) => isSuperAdmin(user as AccessUser),
  },
});

export const Sites: CollectionConfig = {
  slug: "sites",
  labels: { singular: "Site", plural: "Sites" },
  admin: {
    useAsTitle: "name",
    defaultColumns: ["name", "slug", "domain", "active"],
  },
  access: {
    read: ({ req }) => {
      const user = req.user as AccessUser;
      if (!user || isInactive(user)) return false;
      if (isApiToken(user)) {
        const site = tokenSiteId(user);
        if (site === null) return false;
        return tokenSiteIsActive(req).then((active) =>
          active ? { id: { equals: site } } : false,
        );
      }
      return isUser(user);
    },
    create: ({ req }) => isSuperAdmin(req.user as AccessUser),
    update: ({ req }) =>
      isSuperAdmin(req.user as AccessUser) ||
      isSiteAdmin(req.user as AccessUser),
    delete: ({ req }) => isSuperAdmin(req.user as AccessUser),
    readVersions: () => false,
  },
  hooks: {
    beforeOperation: [forcePublishedForTokens],
    beforeDelete: [refuseUsedSiteDelete],
    beforeValidate: [
      ({ data, originalDoc }) => {
        if (!data) return data;
        for (const key of ["revalidateSecret", "previewSecret"] as const) {
          const value = data[key];
          // Empty means "generate". Unchanged values are not re-checked, so an
          // edit by a site-admin is never blocked by a stored secret.
          if (value === undefined || value === null || value === "") continue;
          if (value === originalDoc?.[key]) continue;
          const result = validateSiteSecret(value);
          if (result !== true) {
            throw new APIError(`${key}: ${result}`, 400, undefined, true);
          }
        }
        for (const key of ["revalidateUrl", "previewUrl"] as const) {
          const value = data[key];
          if (value === undefined || value === null || value === "") continue;
          const result = validateOutboundUrl(value, {
            production: env.NODE_ENV === "production",
          });
          if (!result.ok) {
            throw new APIError(
              `${key}: ${result.reason}`,
              400,
              undefined,
              true,
            );
          }
        }
        return data;
      },
    ],
    beforeChange: [
      ({ data, operation }) => {
        const next = { ...data };
        for (const key of ["revalidateSecret", "previewSecret"] as const) {
          const missing = next[key] === "" || next[key] === null;
          if (missing || (operation === "create" && next[key] === undefined)) {
            next[key] = generateSecret();
          }
        }
        return next;
      },
    ],
  },
  fields: [
    { name: "name", type: "text", required: true },
    {
      name: "slug",
      type: "text",
      required: true,
      unique: true,
      index: true,
      access: superAdminUpdateOnly,
      validate: (value: string | null | undefined) =>
        value && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
          ? true
          : "Lowercase Latin letters, digits and hyphens only.",
      admin: {
        description: "Public identifier (CMS_SITE_ID in the frontend).",
      },
    },
    { name: "domain", type: "text", access: superAdminUpdateOnly },
    {
      name: "locales",
      type: "select",
      hasMany: true,
      required: true,
      defaultValue: [...LOCALE_CODES],
      options: LOCALE_CODES.map((code) => ({ label: code, value: code })),
    },
    {
      name: "defaultLocale",
      type: "select",
      required: true,
      defaultValue: "fa",
      options: LOCALE_CODES.map((code) => ({ label: code, value: code })),
    },
    {
      name: "active",
      type: "checkbox",
      defaultValue: true,
      access: superAdminUpdateOnly,
    },
    urlField(
      "revalidateUrl",
      "Frontend endpoint that receives signed revalidation webhooks (https:// in production).",
    ),
    secretField("revalidateSecret", "HMAC secret for revalidation webhooks."),
    urlField(
      "previewUrl",
      "Frontend origin used to build draft preview links (https:// in production).",
    ),
    secretField("previewSecret", "HMAC secret for preview tokens."),
  ],
};
