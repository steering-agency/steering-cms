import type { CollectionSlug, PayloadRequest, Where } from "payload";
import { items, object, type ContentData } from "./values";
import { isLocaleCode, type LocaleCode } from "@/lib/locales";

export const LANGUAGE_COLLECTIONS = [
  "pages",
  "posts",
  "projects",
  "categories",
  "media",
  "site-settings",
  "navigation",
  "footer",
] as const;

export const SINGLETONS = ["site-settings", "navigation", "footer"] as const;

export const usesLanguages = (collection: string): boolean =>
  (LANGUAGE_COLLECTIONS as readonly string[]).includes(collection);

export const singleton = (collection: string): boolean =>
  (SINGLETONS as readonly string[]).includes(collection);

export function hasDrafts(
  req: PayloadRequest,
  collection: CollectionSlug,
): boolean {
  return Boolean(req.payload.collections[collection]?.config.versions?.drafts);
}

export const isLive = (doc: ContentData, drafts: boolean): boolean =>
  Boolean(doc.id) && !doc.deletedAt && (!drafts || doc._status === "published");

export function languagesOf(
  doc: ContentData,
  fallback: LocaleCode,
): LocaleCode[] {
  return doc.languages == null
    ? [fallback]
    : items(doc.languages).filter(isLocaleCode);
}

export async function mainRow(
  req: PayloadRequest,
  collection: CollectionSlug,
  id: number | string,
): Promise<ContentData> {
  return object(
    await req.payload.db.findOne({
      collection,
      where: { id: { equals: id } },
      locale: "all",
      req,
    }),
  );
}

export async function latestVersion(
  req: PayloadRequest,
  collection: CollectionSlug,
  id: number | string,
): Promise<
  { id: number | string; updatedAt: string; doc: ContentData } | undefined
> {
  if (!hasDrafts(req, collection)) return undefined;
  const where: Where = {
    and: [{ parent: { equals: id } }, { latest: { equals: true } }],
  };
  const { docs } = await req.payload.db.findVersions({
    collection,
    where,
    locale: "all",
    limit: 1,
    pagination: false,
    sort: "-id",
    req,
  });
  const latest = docs[0];
  if (latest)
    return {
      id: latest.id,
      updatedAt: latest.updatedAt,
      doc: { ...object(latest.version), id },
    };
}

export async function latestRow(
  req: PayloadRequest,
  collection: CollectionSlug,
  id: number | string,
): Promise<ContentData> {
  return (
    (await latestVersion(req, collection, id))?.doc ??
    mainRow(req, collection, id)
  );
}
