import type {
  CollectionBeforeOperationHook,
  PayloadRequest,
  Where,
} from "payload";
import {
  canReachDocument,
  LOCKS_SLUG,
  sameTransaction,
  type Lock,
} from "@/access/lockedDocuments";
import type { AccessUser } from "@/access/roles";
import { extractID } from "@/lib/extractID";

async function holderMayLock(
  req: PayloadRequest,
  lock: Lock,
  collection: string,
): Promise<boolean> {
  const holderId = extractID(lock.user?.value);
  const documentId = extractID(lock.document?.value);
  if (lock.user?.relationTo !== "users" || holderId === null) return false;
  if (documentId === null) return false;
  const holder = await req.payload.findByID({
    collection: "users",
    id: holderId,
    depth: 0,
    disableErrors: true,
    overrideAccess: true,
    req: sameTransaction(req),
  });
  if (!holder) return false;
  return canReachDocument(
    req,
    { ...holder, collection: "users" } as AccessUser,
    collection,
    documentId,
  );
}

/**
 * The admin form action creates a lock for any document id without checking
 * access to it. Before Payload checks the locks on an update or delete, remove
 * those whose holder is disabled or cannot reach the document.
 *
 * Only those locks go. Setting `overrideLock` instead would also discard a real
 * lock on the same document, because Payload looks at the newest one only.
 *
 * This runs before access and validation. The removal is part of the operation's
 * transaction, so a refused write leaves every lock in place.
 */
export const ignoreForeignLocks: CollectionBeforeOperationHook = async ({
  args,
  collection,
  operation,
  req,
}) => {
  if (operation !== "update" && operation !== "delete") return args;
  // Payload only checks locks when the caller asked it to (REST does).
  const { id, overrideLock } = args as {
    id?: number | string;
    overrideLock?: boolean;
  };
  if (!req.user || overrideLock !== false) return args;

  const and: Where[] = [{ "document.relationTo": { equals: collection.slug } }];
  // Bulk operations carry no id, so look at every lock of the collection.
  if (id !== undefined) and.push({ "document.value": { equals: id } });
  const locks = await req.payload.find({
    collection: LOCKS_SLUG,
    where: { and },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req: sameTransaction(req),
  });

  const foreign: (number | string)[] = [];
  for (const lock of locks.docs as unknown as Lock[]) {
    if (String(extractID(lock.user?.value)) === String(req.user.id)) continue;
    if (!(await holderMayLock(req, lock, collection.slug))) {
      foreign.push(lock.id);
    }
  }
  if (foreign.length > 0) {
    await req.payload.db.deleteMany({
      collection: LOCKS_SLUG,
      where: { id: { in: foreign } },
      req,
    });
  }
  return args;
};
