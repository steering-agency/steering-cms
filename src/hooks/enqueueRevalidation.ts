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

type RequestWithLiveFlag = {
  revalidationWasLive?: boolean;
};

function localeOf(reqLocale: unknown): string | null {
  return isLocaleCode(reqLocale) ? reqLocale : null;
}

function slugOf(doc: Record<string, unknown> | undefined): string | null {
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

async function readLiveStatus(
  req: Parameters<CollectionAfterChangeHook>[0]["req"],
  collectionSlug: string,
  id: unknown,
): Promise<string | undefined> {
  const live = await req.payload.find({
    collection: collectionSlug as never,
    where: { id: { equals: id } },
    draft: false,
    overrideAccess: true,
    depth: 0,
    limit: 1,
    req,
  });
  return (live.docs[0] as { _status?: string } | undefined)?._status;
}

/**
 * Queue a signed revalidation webhook after the save commits.
 * Failures never fail the CMS write.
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
    (req as typeof req & RequestWithLiveFlag).revalidationWasLive =
      (await readLiveStatus(req, collectionSlug, originalDoc.id)) ===
      "published";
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
    const slug = slugOf(record);
    const previousSlugValue = slugOf(previous);
    const previousSlug =
      previousSlugValue && previousSlugValue !== slug
        ? previousSlugValue
        : undefined;

    let event: RevalidationEvent | null = null;

    if (options.drafts) {
      if (record._status === "published") {
        event = "publish";
      } else {
        const liveStatus = await readLiveStatus(req, collectionSlug, record.id);
        if (liveStatus === "published") {
          event = null;
        } else if (
          previous?._status === "published" ||
          (req as typeof req & RequestWithLiveFlag).revalidationWasLive === true
        ) {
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
    if (siteId === null) return doc;
    await queueJob(req, {
      siteId: String(siteId),
      collection: collectionSlug,
      slug: slugOf(record),
      locale: localeOf(req.locale),
      event: "delete",
      eventId: crypto.randomUUID(),
    });
    return doc;
  };

  return { beforeChange, afterChange, afterDelete };
}
