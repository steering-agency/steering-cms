import { APIError, type CollectionBeforeValidateHook } from "payload";
import { isSiteAdmin, isSuperAdmin, type AccessUser } from "@/access/roles";
import { extractID } from "@/lib/extractID";
import { userSiteIds } from "@/access/siteScope";

/**
 * Site-admin actors may only create/manage site-editors on their own sites.
 * (Super-admins are unrestricted; Local API calls without a user are trusted.)
 */
export const guardUserWrites: CollectionBeforeValidateHook = ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  const actor = req.user as AccessUser;
  if (!actor || isSuperAdmin(actor)) return data;

  if (!isSiteAdmin(actor)) {
    // Site-editors may only edit themselves; field access strips role/sites.
    return data;
  }

  const isSelf =
    operation === "update" &&
    originalDoc?.id !== undefined &&
    String(originalDoc.id) === String(actor?.id);
  if (isSelf) return data; // role/sites are not writable on self (field access)

  const role = data?.role ?? originalDoc?.role;
  if (role !== "site-editor") {
    throw new APIError("Site admins can only manage site-editors.", 403);
  }

  const rows = (data?.sites ?? originalDoc?.sites ?? []) as {
    site?: unknown;
  }[];
  const targetSites = rows
    .map((row) => extractID(row?.site))
    .filter((id): id is number | string => id !== null);
  const own = userSiteIds(actor).map(String);
  if (
    targetSites.length === 0 ||
    !targetSites.every((id) => own.includes(String(id)))
  ) {
    throw new APIError(
      "Assign at least one site, and only sites you administer.",
      403,
    );
  }
  return data;
};
