import type { Access, CollectionConfig, FieldAccess, Where } from "payload";
import { APIError } from "payload";
import { tenantsArrayField } from "@payloadcms/plugin-multi-tenant/fields";
import {
  hasRole,
  isInactive,
  isSiteAdmin,
  isSiteEditor,
  isSuperAdmin,
  isUser,
  ROLES,
  type AccessUser,
} from "@/access/roles";
import { env } from "@/env";
import { firstUserIsSuperAdmin } from "@/hooks/firstUserIsSuperAdmin";
import { guardUserWrites } from "@/hooks/guardUserWrites";
import {
  refuseRefreshWhenDisabled,
  revokeSessionsOfDisabledUser,
} from "@/hooks/revokeSessions";

/** super-admin always; site-admin only when editing someone else. */
const manageOthersOnly: FieldAccess = ({ req, id }) => {
  const user = req.user as AccessUser;
  if (isSuperAdmin(user)) return true;
  if (isSiteAdmin(user)) {
    return id === undefined || String(id) !== String(user?.id);
  }
  return false;
};

const sitesField = tenantsArrayField({
  tenantsArrayFieldName: "sites",
  tenantsArrayTenantFieldName: "site",
  tenantsCollectionSlug: "sites",
  arrayFieldAccess: {
    create: manageOthersOnly,
    update: manageOthersOnly,
  },
});

export const Users: CollectionConfig = {
  slug: "users",
  labels: { singular: "User", plural: "Users" },
  admin: {
    useAsTitle: "email",
    defaultColumns: ["email", "name", "role", "active"],
  },
  auth: {
    maxLoginAttempts: 5,
    lockTime: 15 * 60 * 1000,
    cookies: {
      // Follows the public URL, so local http login keeps working.
      secure: new URL(env.CMS_PUBLIC_URL).protocol === "https:",
      sameSite: "Lax",
    },
  },
  access: {
    read: ({ req }) => {
      const user = req.user as AccessUser;
      if (!user || isInactive(user)) return false;
      if (isSuperAdmin(user) || isSiteAdmin(user)) return true; // plugin adds site scope
      if (isSiteEditor(user)) return { id: { equals: user?.id as number } };
      return false;
    },
    create: ({ req }) => {
      const user = req.user as AccessUser;
      return !isInactive(user) && hasRole(user, ["super-admin", "site-admin"]);
    },
    update: (({ req }) => {
      const user = req.user as AccessUser;
      if (!user || isInactive(user)) return false;
      if (isSuperAdmin(user)) return true;
      if (isSiteAdmin(user)) {
        const where: Where = {
          or: [
            { id: { equals: user?.id as number } },
            { role: { equals: "site-editor" } },
          ],
        };
        return where;
      }
      if (isSiteEditor(user)) return { id: { equals: user?.id as number } };
      return false;
    }) satisfies Access,
    delete: ({ req }) => {
      const user = req.user as AccessUser;
      if (!user || isInactive(user)) return false;
      if (isSuperAdmin(user)) return true;
      if (isSiteAdmin(user)) return { role: { equals: "site-editor" } };
      return false;
    },
    readVersions: () => false,
    admin: ({ req }) => isUser(req.user as AccessUser),
    // Without this the multi-tenant plugin lets any signed-in actor, API
    // tokens included, reset another account's login lockout.
    unlock: ({ req }) => {
      const user = req.user as AccessUser;
      if (isSuperAdmin(user)) return true;
      // The plugin narrows this to the site-admin's own sites.
      if (isSiteAdmin(user)) return { role: { equals: "site-editor" } };
      return false;
    },
  },
  hooks: {
    beforeLogin: [
      ({ user }) => {
        if ((user as { active?: boolean }).active === false) {
          throw new APIError("This account is disabled.", 403);
        }
        return user;
      },
    ],
    beforeValidate: [firstUserIsSuperAdmin, guardUserWrites],
    beforeChange: [revokeSessionsOfDisabledUser],
    beforeOperation: [refuseRefreshWhenDisabled],
  },
  fields: [
    { name: "name", type: "text" },
    {
      name: "role",
      type: "select",
      required: true,
      defaultValue: "site-editor",
      options: ROLES.map((role) => ({ label: role, value: role })),
      access: { create: manageOthersOnly, update: manageOthersOnly },
    },
    {
      ...sitesField,
      admin: {
        description: "Sites this user can access. Ignored for super-admins.",
        condition: (data) => data?.role !== "super-admin",
      },
      validate: (
        value: unknown,
        { siblingData }: { siblingData?: unknown },
      ) => {
        const role = (siblingData as { role?: string } | undefined)?.role;
        if (role && role !== "super-admin") {
          return Array.isArray(value) && value.length > 0
            ? true
            : "Assign at least one site.";
        }
        return true;
      },
    },
    {
      name: "active",
      type: "checkbox",
      defaultValue: true,
      access: { create: manageOthersOnly, update: manageOthersOnly },
    },
  ],
};
