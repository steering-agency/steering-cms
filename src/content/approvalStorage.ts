import { isDeepStrictEqual } from "node:util";
import { APIError, type CollectionSlug, type PayloadRequest } from "payload";
import { extractID } from "@/lib/extractID";
import { type Approvals } from "./approvals";
import { latestVersion, mainRow } from "./state";
import { writeDatabase } from "./transaction";
import type { ContentData } from "./values";

export function rejectChangedContent(): never {
  throw new APIError(
    "The stored content changed during approval. Review it again.",
    409,
  );
}

function verifyApprovalWrite(
  before: ContentData,
  after: ContentData,
  approvals: Approvals,
) {
  if (!isDeepStrictEqual(after, { ...before, approvals }))
    rejectChangedContent();
}

// Called only after the write hooks or language action have authorized and locked the document.
// Keep the adapter on its column-only path. Including a has-many field would replace child rows.
export async function storeLiveApprovals(
  req: PayloadRequest,
  collection: CollectionSlug,
  before: ContentData,
  approvals: Approvals,
) {
  const id = extractID(before);
  const site = extractID(before.site);
  if (id == null || site == null) rejectChangedContent();
  await writeDatabase(req);
  await req.payload.db.updateOne({
    collection,
    where: { id: { equals: id }, site: { equals: site } },
    options: { atomic: true },
    // Null tells the adapter to leave its automatic timestamp alone.
    data: { approvals, updatedAt: null },
    req,
  });
  const after = await mainRow(req, collection, id);
  verifyApprovalWrite(before, after, approvals);
  return after;
}

export async function storeVersionApprovals(
  req: PayloadRequest,
  collection: CollectionSlug,
  before: NonNullable<Awaited<ReturnType<typeof latestVersion>>>,
  approvals: Approvals,
) {
  const id = extractID(before.doc);
  if (id == null) rejectChangedContent();
  await writeDatabase(req);
  await req.payload.db.updateVersion({
    collection,
    id: before.id,
    versionData: {
      updatedAt: before.updatedAt,
      version: { approvals, updatedAt: before.doc.updatedAt },
    },
    req,
    returning: false,
  });
  const after = await latestVersion(req, collection, id);
  if (!after || after.id !== before.id || after.updatedAt !== before.updatedAt)
    rejectChangedContent();
  verifyApprovalWrite(before.doc, after.doc, approvals);
  return after.doc;
}
