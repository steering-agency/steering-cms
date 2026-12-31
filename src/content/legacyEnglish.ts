import { isDeepStrictEqual } from "node:util";
import type { CollectionSlug, PayloadRequest } from "payload";
import type { ContentIssue } from "@/blocks/validation";
import { extractID } from "@/lib/extractID";
import { hasValue, object, type ContentData } from "./values";

export const CONTENT_MODEL_MIGRATION = "20261230_130336_content_model";

/** Only requirements introduced by B2 can differ on a preserved B1 read. */
function addedRequirement(collection: string, doc: ContentData, path: string) {
  if (path === "title") {
    const title = object(doc.title).en;
    return typeof title === "string" && title.length > 200;
  }
  if (path === "category" && collection !== "pages")
    return !hasValue(doc.category);
  if (collection !== "projects") return false;
  if (path === "client") return !hasValue(object(doc.client).en);
  return (path === "cover" || path === "displayDate") && !hasValue(doc[path]);
}

/** Prove the live English read comes from an unchanged pre-upgrade publication. */
export async function preservesLegacyEnglish(
  req: PayloadRequest,
  collection: CollectionSlug,
  doc: ContentData,
  issues: ContentIssue[],
) {
  if (
    !["pages", "posts", "projects"].includes(collection) ||
    doc.approvals != null ||
    !hasValue(object(doc.title).en) ||
    !issues.every(({ path }) => addedRequirement(collection, doc, path))
  )
    return false;
  const id = extractID(doc);
  if (id == null || typeof doc.updatedAt !== "string") return false;

  // The migration ledger and version timestamps are written by the server.
  // A matching pre-upgrade version is required in addition to the live status.
  const migration = await req.payload.db.findOne({
    collection: "payload-migrations",
    where: {
      name: { equals: CONTENT_MODEL_MIGRATION },
      batch: { greater_than: 0 },
    },
    select: { createdAt: true },
    req,
  });
  const cutoff = object(migration).createdAt;
  if (typeof cutoff !== "string" || doc.updatedAt >= cutoff) return false;

  const { docs: versions } = await req.payload.db.findVersions({
    collection,
    where: {
      and: [
        { parent: { equals: id } },
        { "version._status": { equals: "published" } },
        { "version.updatedAt": { equals: doc.updatedAt } },
        { createdAt: { less_than: cutoff } },
      ],
    },
    locale: "all",
    limit: 1,
    sort: "-id",
    req,
  });
  if (!versions[0]) return false;
  // The migration supplies languages, and the live slug index stores a derived key.
  const { id: _id, languages: _languages, slugKey: _slugKey, ...live } = doc;
  const {
    languages: _legacyLanguages,
    slugKey: _versionSlugKey,
    ...version
  } = object(versions[0].version);
  return isDeepStrictEqual(live, version);
}
