import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeChangeHook,
} from "payload";
import { extractID } from "@/lib/extractID";
import { isLocaleCode } from "@/lib/locales";

export type RevalidationEvent = "publish" | "unpublish" | "update" | "delete";

type RevalidationInput = {
  siteId: string;
  collection: string;
  slug: string | null;
  previousSlug?: string | null;
  locale: string | null;
  event: RevalidationEvent;
  eventId: string;
};

type LiveState = { status: string | undefined; slug: string | null };

/** State before the write, keyed per document: bulk updates share one `req`. */
type RequestWithLiveState = {
  revalidationLive?: Record<string, LiveState>;
};

function localeOf(reqLocale: unknown): string | null {
  return isLocaleCode(reqLocale) ? reqLocale : null;
}

function slugOf(
  doc: Record<string, unknown> | undefined,
  locale?: string | null,
): string | null {
  if (
    Array.isArray(doc?.languages) &&
    (!locale || !doc.languages.includes(locale))
  )
    return null;
  const slug = doc?.slug;
  return typeof slug === "string" ? slug : null;
}

async function queueJob(
  req: Parameters<CollectionAfterChangeHook>[0]["req"],
  input: RevalidationInput,
): Promise<void> {
  try {
    await req.payload.jobs.queue({
      task: "revalidateSite",
      input,
      req,
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    req.payload.logger.error(
      {
        collection: input.collection,
        event: input.event,
        eventId: input.eventId,
        errorName: name,
        siteId: input.siteId,
      },
      "Failed to enqueue revalidation job",
    );
  }
}

async function readLive(
  req: Parameters<CollectionAfterChangeHook>[0]["req"],
  collectionSlug: string,
  id: unknown,
): Promise<LiveState> {
  const live = await req.payload.find({
    collection: collectionSlug as never,
    where: { id: { equals: id } },
    draft: false,
    overrideAccess: true,
    depth: 0,
    limit: 1,
    req,
  });
  const doc = live.docs[0] as Record<string, unknown> | undefined;
  return {
    status: doc?._status as string | undefined,
    slug: slugOf(doc, localeOf(req.locale)),
  };
}

/**
 * Queue a signed revalidation webhook after the save commits.
 * Delivery failures never affect the CMS write. The job is stored in the save's
 * own transaction, so if the database cannot store it, the save fails too.
 */
export function enqueueRevalidation(
  collectionSlug: string,
  options: { drafts: boolean },
): {
  beforeChange: CollectionBeforeChangeHook;
  afterChange: CollectionAfterChangeHook;
  afterDelete: CollectionAfterDeleteHook;
} {
  const beforeChange: CollectionBeforeChangeHook = async ({
    req,
    originalDoc,
    operation,
  }) => {
    if (!options.drafts || operation !== "update" || !originalDoc?.id) return;
    const request = req as typeof req & RequestWithLiveState;
    (request.revalidationLive ??= {})[`${collectionSlug}:${originalDoc.id}`] =
      await readLive(req, collectionSlug, originalDoc.id);
  };

  const afterChange: CollectionAfterChangeHook = async ({
    doc,
    previousDoc,
    req,
  }) => {
    const record = doc as Record<string, unknown>;
    const previous = previousDoc as Record<string, unknown> | undefined;
    const siteId = extractID(record.site);
    if (siteId === null) return doc;

    const locale = localeOf(req.locale);
    const slug = slugOf(record, locale);
    const before = (req as typeof req & RequestWithLiveState)
      .revalidationLive?.[`${collectionSlug}:${record.id}`];
    const wasLive = before?.status === "published";
    // With drafts, `previousDoc` is the latest draft, so only the published
    // slug from before the write identifies the old public URL.
    const previousSlugValue =
      options.drafts && record._status === "published"
        ? wasLive
          ? before.slug
          : null
        : slugOf(previous, locale);
    const previousSlug =
      previousSlugValue && previousSlugValue !== slug
        ? previousSlugValue
        : undefined;

    let event: RevalidationEvent | null = null;

    if (options.drafts) {
      if (record._status === "published" && !record.deletedAt) {
        event = "publish";
      } else {
        const { status: liveStatus } = await readLive(
          req,
          collectionSlug,
          record.id,
        );
        if (liveStatus === "published" && !record.deletedAt) {
          event = null;
        } else if (previous?._status === "published" || wasLive) {
          event = "unpublish";
        }
      }
    } else {
      event = "update";
    }

    if (!event) return doc;

    await queueJob(req, {
      siteId: String(siteId),
      collection: collectionSlug,
      slug,
      previousSlug,
      locale,
      event,
      eventId: crypto.randomUUID(),
    });
    return doc;
  };

  const afterDelete: CollectionAfterDeleteHook = async ({ doc, req }) => {
    const record = doc as Record<string, unknown>;
    const siteId = extractID(record.site);
    if (
      siteId === null ||
      (options.drafts && (record._status !== "published" || record.deletedAt))
    )
      return doc;
    await queueJob(req, {
      siteId: String(siteId),
      collection: collectionSlug,
      slug: slugOf(record, localeOf(req.locale)),
      locale: localeOf(req.locale),
      event: "delete",
      eventId: crypto.randomUUID(),
    });
    return doc;
  };

  return { beforeChange, afterChange, afterDelete };
}
