import type { Access, CollectionSlug, PayloadRequest, Where } from "payload";
import { extractID } from "@/lib/extractID";
import { isSuperAdmin, isUser, type AccessUser } from "./roles";
import { userSiteIds } from "./siteScope";

export const LOCKS_SLUG = "payload-locked-documents";

export type Lock = {
  id: number | string;
  document?: { relationTo: string; value: unknown } | null;
  user?: { relationTo: string; value: unknown } | null;
};

/**
 * Lets a nested query join the running transaction without handing it the
 * request: the Local API would overwrite that request's user, locale fallback
 * and query while the operation is still using them.
 */
export const sameTransaction = (req: PayloadRequest) => ({
  transactionID: req.transactionID,
});

/**
 * Whether `user` can reach a document, judged by that collection's own read
 * access, so site scoping and roles are not repeated here.
 */
export async function canReachDocument(
  req: PayloadRequest,
  user: AccessUser,
  collection: string,
  id: number | string,
): Promise<boolean> {
  if (!isUser(user)) return false;
  if (isSuperAdmin(user)) return true;
  const found = await req.payload.find({
    collection: collection as CollectionSlug,
    where: { id: { equals: id } },
    user,
    overrideAccess: false,
    disableErrors: true,
    depth: 0,
    limit: 1,
    req: sameTransaction(req),
  });
  return found.docs.length > 0;
}

async function canReachLockedDocument(
  req: PayloadRequest,
  lockId: number | string,
): Promise<boolean> {
  const lock = (await req.payload.findByID({
    collection: LOCKS_SLUG,
    id: lockId,
    depth: 0,
    disableErrors: true,
    overrideAccess: true,
    req: sameTransaction(req),
  })) as Lock | null;
  const documentId = extractID(lock?.document?.value);
  if (!lock?.document || documentId === null) return false;
  return canReachDocument(
    req,
    req.user as AccessUser,
    lock.document.relationTo,
    documentId,
  );
}

/** A take-over writes one thing: the caller as the new holder. */
function isTakeOver(data: unknown, user: AccessUser): boolean {
  if (!data || typeof data !== "object") return false;
  if (Object.keys(data).some((key) => key !== "user")) return false;
  const holder = (data as Lock).user;
  return (
    holder?.relationTo === "users" &&
    String(extractID(holder.value)) === String(user?.id)
  );
}

/**
 * Payload lets every admin user read and write every lock. Locks are narrowed
 * to the caller's sites. Payload itself writes locks through the database
 * adapter, so none of this affects the admin UI's own bookkeeping.
 */
export const lockedDocumentsAccess: {
  create: Access;
  read: Access;
  update: Access;
  delete: Access;
} = {
  create: () => false,

  // Locks held by super-admins, or by users who share a site with the caller.
  // Payload reads locks with access checks, so a real holder must stay visible.
  read: async ({ req }) => {
    const user = req.user as AccessUser;
    if (!isUser(user)) return false;
    if (isSuperAdmin(user)) return true;
    const sites = userSiteIds(user);
    const or: Where[] = [
      { id: { equals: user?.id } },
      { role: { equals: "super-admin" } },
    ];
    if (sites.length > 0) or.push({ "sites.site": { in: sites } });
    const holders = await req.payload.find({
      collection: "users",
      where: { or },
      depth: 0,
      pagination: false,
      overrideAccess: true,
      req: sameTransaction(req),
    });
    const and: Where[] = [
      { "user.relationTo": { equals: "users" } },
      { "user.value": { in: holders.docs.map((holder) => holder.id) } },
    ];
    return { and };
  },

  update: async ({ req, id, data }) => {
    const user = req.user as AccessUser;
    if (!isUser(user) || id === undefined || !isTakeOver(data, user)) {
      return false;
    }
    return canReachLockedDocument(req, id);
  },

  delete: async ({ req, id }) => {
    const user = req.user as AccessUser;
    if (!isUser(user)) return false;
    if (isSuperAdmin(user)) return true;
    return id === undefined ? false : canReachLockedDocument(req, id);
  },
};
