/**
 * One slug per site, collection and language, drafts included.
 *
 * The database only guarantees this for published documents. The rest is
 * checked inside the save's transaction, under an advisory lock that makes
 * saves to one collection of one site wait for each other.
 */
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import {
  APIError,
  ValidationError,
  type CollectionAfterChangeHook,
  type CollectionBeforeChangeHook,
  type CollectionBeforeOperationHook,
  type CollectionBeforeValidateHook,
  type PayloadRequest,
  type Where,
} from "payload";
import { sameTransaction } from "@/access/lockedDocuments";
import { extractID } from "@/lib/extractID";
import { planSlugs } from "@/fields/slug";
import { LOCALE_CODES, defaultLocaleOf, type LocaleCode } from "@/lib/locales";
import { claimInBulkEdit, isBulkEdit, rejectWritten } from "./uniqueErrors";

export type SlugCollection = "pages" | "posts" | "projects" | "categories";

/** Collections whose saves wait for each other, one site at a time. */
type LockScope = SlugCollection | "redirects";

type Claim = { site: number; locale: LocaleCode; slug: string };

/** A document read with `locale: "all"`. */
type AllLocales = {
  slug?: Partial<Record<LocaleCode, string | null>>;
  site?: unknown;
  _status?: string;
};

const LOCK_WAIT_MS = 10_000;

export function siteID(value: unknown): number | null {
  const id = Number(extractID(value));
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}

// Short enough to be read in the admin's sidebar, which cuts long messages off.
export const slugTakenMessage = (locale: string) =>
  `Slug already used (${locale}).`;

function refusal(
  req: PayloadRequest,
  collection: SlugCollection,
  id: number | string,
  locale: LocaleCode,
): ValidationError {
  return new ValidationError(
    {
      collection,
      id,
      errors: [{ path: "slug", message: slugTakenMessage(locale) }],
    },
    req.t,
  );
}

/** Whether another document of the site has the slug, live or in its latest version. */
export async function slugTaken(
  req: PayloadRequest,
  collection: SlugCollection,
  claim: Claim,
  ownID?: number | string,
): Promise<boolean> {
  for (const draft of collection === "categories" ? [false] : [false, true]) {
    const and: Where[] = [
      { slug: { equals: claim.slug } },
      { site: { equals: claim.site } },
    ];
    // An unpublished main row keeps the slug it was created with.
    if (!draft && collection !== "categories")
      and.push({ _status: { equals: "published" } });
    if (ownID !== undefined && ownID !== null) {
      and.push({ id: { not_equals: ownID } });
    }
    const found = await req.payload.find({
      collection,
      where: { and },
      draft,
      locale: claim.locale,
      fallbackLocale: false,
      depth: 0,
      limit: 1,
      overrideAccess: true,
      req: sameTransaction(req),
    });
    if (found.docs.length > 0) return true;
  }
  return false;
}

async function readAllLocales(
  req: PayloadRequest,
  collection: SlugCollection,
  id: number | string,
  draft: boolean,
): Promise<AllLocales | undefined> {
  const found = await req.payload.find({
    collection,
    where: { id: { equals: id } },
    draft,
    locale: "all",
    depth: 0,
    limit: 1,
    overrideAccess: true,
    req: sameTransaction(req),
  });
  return found.docs[0] as unknown as AllLocales | undefined;
}

/** The slugs of the published row, or nothing while it is not published. */
export async function publishedSlugs(
  req: PayloadRequest,
  collection: SlugCollection,
  id: number | string,
): Promise<AllLocales["slug"]> {
  const row = await readAllLocales(req, collection, id, false);
  return collection === "categories" || row?._status === "published"
    ? row?.slug
    : undefined;
}

function claimsOf(site: number | null, slugs: AllLocales["slug"]): Claim[] {
  if (site === null) return [];
  return LOCALE_CODES.flatMap((locale) => {
    const slug = slugs?.[locale];
    return slug ? [{ site, locale, slug }] : [];
  });
}

const keyOf = (collection: SlugCollection, claim: Claim) =>
  `${collection}:${claim.site}:${claim.locale}:${claim.slug}`;

/** What the document holds now: its live slugs and those of its latest version. */
async function heldClaims(
  req: PayloadRequest,
  collection: SlugCollection,
  id: number | string,
): Promise<Claim[]> {
  const live = await readAllLocales(req, collection, id, false);
  const latest = await readAllLocales(req, collection, id, true);
  const claims = [
    ...(live?._status === "published"
      ? claimsOf(siteID(live.site), live.slug)
      : []),
    ...claimsOf(siteID(latest?.site), latest?.slug),
  ];
  return [
    ...new Map(
      claims.map((claim) => [keyOf(collection, claim), claim]),
    ).values(),
  ];
}

const busy = () =>
  new APIError(
    "Another save for this site is still running. Try again.",
    409,
    undefined,
    true,
  );

const postgresCode = (error: unknown): unknown =>
  (error as { cause?: { code?: unknown }; code?: unknown }).cause?.code ??
  (error as { code?: unknown }).code;

/**
 * Takes the lock on the save's own transaction, which releases it on commit or
 * rollback.
 */
async function lockScope(
  req: PayloadRequest,
  collection: LockScope,
  site: number,
): Promise<void> {
  const adapter = req.payload.db as unknown as PostgresAdapter;
  const transactionID = await req.transactionID;
  const db = transactionID ? adapter.sessions?.[transactionID]?.db : undefined;
  // Without a transaction there is nothing to hold the lock for.
  if (!db) return;
  const key = sql`hashtext(${`cms-slug:${collection}`}), ${site}::integer`;

  if (isBulkEdit(req)) {
    // A lock timeout is a database error, so a bulk edit asks instead.
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      const { rows } = (await db.execute(
        sql`SELECT pg_try_advisory_xact_lock(${key}) AS locked`,
      )) as unknown as { rows: { locked: boolean }[] };
      if (rows[0]?.locked) return;
      if (Date.now() >= deadline) throw busy();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  await db.execute(sql`SET LOCAL lock_timeout = '10s'`);
  try {
    await db.execute(sql`SELECT pg_advisory_xact_lock(${key})`);
  } catch (error) {
    // Lock not available, or a deadlock with a save that holds another site.
    const code = postgresCode(error);
    if (code === "55P03" || code === "40P01") throw busy();
    throw error;
  }
  // The limit is for this wait only, not for the rest of the save.
  await db.execute(sql`SET LOCAL lock_timeout TO DEFAULT`);
}

/** Locks the site a document belongs to, or is moving to. */
export const siteLock =
  (collection: LockScope): CollectionBeforeValidateHook =>
  async ({ data, originalDoc, req }) => {
    const site = siteID(data?.site ?? originalDoc?.site);
    if (site !== null) await lockScope(req, collection, site);
    return data;
  };

/**
 * Keeps what the caller sent as `slug`. Payload later fills an omitted field
 * with the stored value, which would look like a statement about it.
 */
const noteStatedSlug: CollectionBeforeOperationHook = ({ args, req }) => {
  const data = (args as { data?: { slug?: unknown } } | undefined)?.data;
  if (data) req.context.statedSlug = data.slug;
  return args;
};

export function uniqueSlugs(collection: SlugCollection): {
  note: CollectionBeforeOperationHook;
  lock: CollectionBeforeValidateHook;
  checkBeforeWrite: CollectionBeforeChangeHook;
  checkAfterWrite: CollectionAfterChangeHook;
} {
  /**
   * Refuses an update before it writes anything, naming the language. A
   * restored version is not covered: its other languages are not in `data`.
   */
  const checkBeforeWrite: CollectionBeforeChangeHook = async ({
    data,
    operation,
    originalDoc,
    req,
  }) => {
    const id = originalDoc?.id as number | string | undefined;
    if (operation !== "update" || id === undefined) return data;
    if (req.context.isRestoringVersion) return data;

    const latest = await readAllLocales(req, collection, id, true);
    // What the slug field is about to store. A refused plan stores nothing:
    // the field reports it.
    const plan = planSlugs({
      incoming: data.slug,
      stated: req.context.statedSlug,
      latest: latest?.slug,
      published: await publishedSlugs(req, collection, id),
      locale: req.locale,
      defaultLocale: defaultLocaleOf(req.payload.config),
      update: true,
      publishing: data._status === "published",
      restoring: false,
    });
    if ("refusal" in plan) return data;
    const claims = claimsOf(siteID(data.site ?? latest?.site), plan.slugs);

    const keys = claims.map((claim) => keyOf(collection, claim));
    if (!claimInBulkEdit(req, keys, id)) {
      throw refusal(req, collection, id, claims[0]!.locale);
    }
    for (const claim of claims) {
      if (await slugTaken(req, collection, claim, id)) {
        throw refusal(req, collection, id, claim.locale);
      }
    }
    return data;
  };

  /**
   * Looks at what was actually stored, so it covers every way of writing:
   * create, draft, publish, restore, duplicate and a move to another site.
   */
  const checkAfterWrite: CollectionAfterChangeHook = async ({ doc, req }) => {
    for (const claim of await heldClaims(req, collection, doc.id)) {
      if (await slugTaken(req, collection, claim, doc.id)) {
        rejectWritten(req, refusal(req, collection, doc.id, claim.locale));
      }
    }
    return doc;
  };

  return {
    note: noteStatedSlug,
    lock: siteLock(collection),
    checkBeforeWrite,
    checkAfterWrite,
  };
}
