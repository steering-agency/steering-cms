import { APIError, type CollectionBeforeValidateHook } from "payload";
import { env } from "@/env";

/**
 * Proof that a create comes from `pnpm ops:admin`, passed as
 * `context[ADMIN_SCRIPT_CONTEXT]`. A symbol, so no request body, query or
 * header can carry it.
 */
export const FROM_ADMIN_SCRIPT: unique symbol = Symbol("admin-script");
export const ADMIN_SCRIPT_CONTEXT = "adminScript";

export const NO_WEB_SIGN_UP =
  "The first administrator is created from the server. See the README.";

/**
 * The very first user becomes super-admin. In production only the
 * administrator script may create it; elsewhere /admin/create-first-user
 * works too. Runs in beforeValidate because `role` is required.
 */
export const firstUserIsSuperAdmin: CollectionBeforeValidateHook = async ({
  data,
  operation,
  req,
}) => {
  if (operation !== "create") return data;
  const fromScript = req.context?.[ADMIN_SCRIPT_CONTEXT] === FROM_ADMIN_SCRIPT;
  const { totalDocs } = await req.payload.count({
    collection: "users",
    overrideAccess: true,
    req,
  });
  if (totalDocs > 0) return data;
  if (env.NODE_ENV === "production" && !fromScript) {
    throw new APIError(NO_WEB_SIGN_UP, 403, undefined, true);
  }
  return { ...data, role: "super-admin" };
};
