import type { CollectionSlug, PayloadRequest, Where } from "payload";
import { isSiteAdmin, isSuperAdmin, type AccessUser } from "@/access/roles";
import type { ContentIssue } from "@/blocks/validation";
import { extractID } from "@/lib/extractID";
import type { LocaleCode } from "@/lib/locales";
import { approvalsOf, fingerprint } from "./approvals";
import {
  referencesOf,
  resolveReferences,
  type ResolvedReferences,
} from "./references";
import {
  hasDrafts,
  isLive,
  languagesOf,
  LANGUAGE_COLLECTIONS,
  mainRow,
} from "./state";
import { hasValue, object, type ContentData } from "./values";

export const canApprove = (user: AccessUser) =>
  isSuperAdmin(user) || isSiteAdmin(user);

export function mediaFieldIssues(
  doc: ContentData,
  locale: LocaleCode,
): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const mime = String(doc.mimeType);
  if (!mime.startsWith("image/") && doc.decorative === true) {
    issues.push({
      path: "decorative",
      message: "Only images can be decorative.",
    });
  }
  if (
    mime.startsWith("image/") &&
    doc.decorative !== true &&
    !hasValue(object(doc.alt)[locale])
  ) {
    issues.push({
      path: "alt",
      message: "Enter a description for this image.",
    });
  }
  if (
    doc.decorative === true &&
    Object.values(object(doc.caption)).some(hasValue)
  ) {
    issues.push({
      path: "caption",
      message: "A decorative image cannot have a caption.",
    });
  }
  if (
    mime !== "video/mp4" &&
    (doc.poster || Object.values(object(doc.transcript)).some(hasValue))
  ) {
    issues.push({
      path: "poster",
      message: "Only videos can have a poster or transcript.",
    });
  }
  return issues;
}

function imageReady(
  req: PayloadRequest,
  image: ContentData,
  locale: LocaleCode,
  defaultLocale: LocaleCode,
): boolean {
  if (image.decorative === true) return true;
  if (
    !languagesOf(image, defaultLocale).includes(locale) ||
    !hasValue(object(image.alt)[locale])
  )
    return false;
  return (
    locale === "en" ||
    approvalsOf(image).fa?.fingerprint ===
      fingerprint(req.payload, "media", image, "fa")
  );
}

export async function publicationMediaIssues(
  req: PayloadRequest,
  references: ResolvedReferences["found"],
  locale: LocaleCode,
  defaultLocale: LocaleCode,
): Promise<ContentIssue[]> {
  const issues: ContentIssue[] = [];
  for (const { reference, target } of references) {
    if (reference.collection !== "media" || reference.legacy) continue;
    if (
      String(target.mimeType).startsWith("image/") &&
      !imageReady(req, target, locale, defaultLocale)
    ) {
      issues.push({
        path: reference.path,
        message: "This image needs a live, approved description.",
      });
    }
    const poster = reference.mime === "video" && extractID(target.poster);
    if (
      poster &&
      !references.some(
        ({ reference: other }) =>
          other.path === reference.path.replace(/\.video$/, ".poster"),
      )
    ) {
      const image = await mainRow(req, "media", poster);
      if (
        extractID(image.site) !== extractID(target.site) ||
        !imageReady(req, image, locale, defaultLocale)
      ) {
        issues.push({
          path: reference.path,
          message: "The video poster needs a live, approved description.",
        });
      }
    }
  }
  return issues;
}

async function* siteContent(
  req: PayloadRequest,
  site: number | string,
  collection: CollectionSlug,
  { history = false }: { history?: boolean } = {},
): AsyncGenerator<ContentData> {
  for (let offset = 0; ; offset += 100) {
    const where: Where = { site: { equals: site } };
    const { docs } = await req.payload.db.find({
      collection,
      where,
      locale: "all",
      req,
      limit: 100,
      page: 1 + offset / 100,
      sort: "id",
    });
    for (const doc of docs) yield doc;
    if (docs.length < 100) break;
  }
  if (history && hasDrafts(req, collection)) {
    for (let offset = 0; ; offset += 100) {
      const where = { "version.site": { equals: site } };
      const { docs } = await req.payload.db.findVersions({
        collection,
        where,
        locale: "all",
        req,
        limit: 100,
        page: 1 + offset / 100,
        sort: "id",
      });
      for (const doc of docs) yield object(doc.version);
      if (docs.length < 100) break;
    }
  }
}

/** The publication site lock is held by both writers and this reverse check. */
export async function ensureMediaStillUsable(
  req: PayloadRequest,
  media: ContentData,
  defaultLocale: LocaleCode,
): Promise<ContentIssue[]> {
  const site = extractID(media.site);
  if (site === null) return [];
  for (const collection of LANGUAGE_COLLECTIONS) {
    if (collection === "categories") continue;
    for await (const doc of siteContent(req, site, collection)) {
      if (!isLive(doc, hasDrafts(req, collection))) continue;
      if (collection === "media" && doc.id === media.id) continue;

      const references = referencesOf(req.payload, collection, doc);
      if (!references.some((relation) => relation.collection === "media"))
        continue;

      const hits = references.some(
        (relation) =>
          relation.collection === "media" &&
          String(relation.id) === String(media.id),
      );
      // A poster held by a video is used only where the block does not supply another.
      const inherited = references.filter(
        (relation) => relation.mime === "video",
      );
      const videoHits = await Promise.all(
        inherited.map(async ({ path, id }) => {
          if (
            references.some(
              (relation) =>
                relation.path === path.replace(/\.video$/, ".poster"),
            )
          )
            return false;
          return (
            String(extractID((await mainRow(req, "media", id)).poster)) ===
            String(media.id)
          );
        }),
      );
      if (!hits && !videoHits.some(Boolean)) continue;

      const resolved = await resolveReferences(req, collection, doc);
      if (
        resolved.issues.some((issue) =>
          references.some(
            (ref) =>
              ref.path === issue.path && String(ref.id) === String(media.id),
          ),
        )
      ) {
        return [
          {
            path: "mimeType",
            message: "A published record needs this media type.",
          },
        ];
      }
      const issues: ContentIssue[] = [];
      for (const locale of languagesOf(doc, defaultLocale)) {
        const watched = resolved.found.filter(
          ({ reference, target }) =>
            String(target.id) === String(media.id) ||
            reference.mime === "video",
        );
        issues.push(
          ...(await publicationMediaIssues(
            req,
            watched,
            locale,
            defaultLocale,
          )),
        );
      }
      if (issues.length)
        return [
          {
            path: "alt",
            message: "A published record needs this media description.",
          },
        ];
    }
  }
  return [];
}

export async function referencedByContent(
  req: PayloadRequest,
  collection: "categories" | "media",
  id: number | string,
  site: number | string,
): Promise<boolean> {
  for (const owner of LANGUAGE_COLLECTIONS) {
    for await (const doc of siteContent(req, site, owner, {
      history: collection === "media",
    })) {
      if (collection === "categories" && !isLive(doc, hasDrafts(req, owner)))
        continue;
      if (owner === collection && String(doc.id) === String(id)) continue;
      if (
        referencesOf(req.payload, owner, doc).some(
          (ref) =>
            ref.collection === collection && String(ref.id) === String(id),
        )
      )
        return true;
    }
  }
  return false;
}
