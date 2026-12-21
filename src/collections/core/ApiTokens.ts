import { randomBytes } from "node:crypto";
import type { CollectionConfig } from "payload";
import { isSuperAdmin, type AccessUser } from "@/access/roles";

const CREATED_API_KEY = "createdApiKey";

const superAdminOnly = ({ req }: { req: { user?: unknown } }) =>
  isSuperAdmin(req.user as AccessUser);

/**
 * Site-scoped, read-only API tokens. Auth header:
 *   Authorization: api-tokens API-Key <key>
 * Never an admin login (local strategy disabled). Not a multi-tenant plugin
 * collection, so every access function on content collections scopes tokens
 * explicitly.
 */
export const ApiTokens: CollectionConfig = {
  slug: "api-tokens",
  labels: { singular: "API token", plural: "API tokens" },
  admin: { useAsTitle: "name", defaultColumns: ["name", "site", "active"] },
  auth: { useAPIKey: true, disableLocalStrategy: true, depth: 0 },
  access: {
    read: superAdminOnly,
    create: superAdminOnly,
    update: superAdminOnly,
    delete: superAdminOnly,
    readVersions: () => false,
    admin: () => false,
  },
  hooks: {
    beforeOperation: [
      ({ args, operation, req }) => {
        if (operation !== "create") return args;
        const data = (args.data ?? {}) as Record<string, unknown>;
        if (typeof data.apiKey !== "string" || data.apiKey.length === 0) {
          data.apiKey = randomBytes(32).toString("base64url");
        }
        data.enableAPIKey = true;
        req.context[CREATED_API_KEY] = data.apiKey;
        return { ...args, data };
      },
    ],
    afterRead: [
      ({ doc, req }) => {
        const created = req.context[CREATED_API_KEY];
        if (typeof created === "string" && created.length > 0) {
          return { ...doc, apiKey: created };
        }
        return doc;
      },
    ],
  },
  fields: [
    { name: "name", type: "text", required: true },
    {
      name: "site",
      type: "relationship",
      relationTo: "sites",
      required: true,
      index: true,
      hasMany: false,
    },
    { name: "active", type: "checkbox", defaultValue: true },
  ],
};
