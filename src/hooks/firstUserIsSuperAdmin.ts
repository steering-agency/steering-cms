import type { CollectionBeforeValidateHook } from "payload";

/**
 * The very first user (created through /admin/create-first-user) becomes
 * super-admin. Runs in beforeValidate because `role` is required.
 */
export const firstUserIsSuperAdmin: CollectionBeforeValidateHook = async ({
  data,
  operation,
  req,
}) => {
  if (operation !== "create") return data;
  const { totalDocs } = await req.payload.count({
    collection: "users",
    overrideAccess: true,
    req,
  });
  if (totalDocs === 0) {
    return { ...data, role: "super-admin" };
  }
  return data;
};
