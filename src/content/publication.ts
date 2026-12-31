import { sql } from "@payloadcms/db-postgres";
import { isDeepStrictEqual } from "node:util";
import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionBeforeChangeHook,
  type CollectionBeforeDeleteHook,
  type CollectionSlug,
  type PayloadRequest,
} from "payload";
import {
  isApiToken,
  isSiteEditor,
  isUser,
  type AccessUser,
} from "@/access/roles";
import type { ContentIssue } from "@/blocks/validation";
import { extractID } from "@/lib/extractID";
import { defaultLocaleOf, isLocaleCode, type LocaleCode } from "@/lib/locales";
import { NOT_COMPLETED } from "@/lib/transactionIntegrity";
import { approvalsOf, fingerprint, type Approval } from "./approvals";
import {
  rejectChangedContent,
  storeLiveApprovals,
  storeVersionApprovals,
} from "./approvalStorage";
import { NOT_ALLOWED, refuseContent } from "./errors";
import {
  canApprove,
  ensureMediaStillUsable,
  mediaFieldIssues,
  publicationMediaIssues,
  referencedByContent,
} from "./mediaSafety";
import { resolveReferences } from "./references";
import {
  hasDrafts,
  isLive,
  languagesOf,
  latestVersion,
  mainRow,
  usesLanguages,
} from "./state";
import { contentIssues } from "./validation";
import { writeDatabase } from "./transaction";
import { items, type ContentData } from "./values";
import { snapshotOf, writeState } from "./writeState";

export async function siteLanguage(
  req: PayloadRequest,
  doc: ContentData,
): Promise<LocaleCode> {
  const id = extractID(doc.site);
  const locale =
    id == null ? undefined : (await mainRow(req, "sites", id)).defaultLocale;
  return isLocaleCode(locale) ? locale : defaultLocaleOf(req.payload.config);
}

export function approval(req: PayloadRequest, fingerprint: string): Approval {
  return {
    approvedBy: isUser(req.user as AccessUser) ? req.user!.id : null,
    approvedAt: new Date().toISOString(),
    fingerprint,
  };
}

function forbid(): never {
  throw new APIError(NOT_ALLOWED, 403, undefined, true);
}

function checkSelectedLanguages(
  req: PayloadRequest,
  collection: CollectionSlug,
  doc: ContentData,
  defaultLocale: LocaleCode,
): LocaleCode[] {
  const chosen = doc.languages;
  const valid = languagesOf(doc, defaultLocale);
  if (
    (chosen != null &&
      (!Array.isArray(chosen) || valid.length !== chosen.length)) ||
    new Set(valid).size !== valid.length ||
    !valid.includes(defaultLocale)
  ) {
    refuseContent(req, collection, [
      {
        path: "languages",
        message: `Include the site's default language (${defaultLocale}).`,
      },
    ]);
  }
  return valid;
}

export const preparePublication: CollectionBeforeChangeHook = async ({
  collection,
  data,
  originalDoc,
  req,
}) => {
  const user = req.user as AccessUser;
  if (isApiToken(user)) forbid();
  const slug = collection.slug;
  const state = writeState(req);
  const { live, latest } = snapshotOf(req, originalDoc?.id);
  const next: ContentData = { ...data };

  next.updatedBy = isUser(user) ? req.user!.id : null;
  if (slug === "redirects") {
    next.source = live.source ?? "manual";
    return next;
  }

  const drafts = hasDrafts(req, slug);
  const oldDefault = await siteLanguage(req, live.id ? live : next);
  const oldLanguages = languagesOf(live, oldDefault);
  const supplied = state?.args.data?.languages;
  next.languages = supplied ?? latest.languages ?? [oldDefault];
  next.approvals = approvalsOf(drafts ? latest : live);

  const trashRestore = Boolean(
    live.deletedAt && state?.args.data?.deletedAt === null,
  );
  const duplicate = Boolean(state?.args.duplicateFromID);
  if (
    state?.restoring ||
    trashRestore ||
    duplicate ||
    state?.operation === "create"
  ) {
    next.approvals = {};
  }
  if (
    drafts &&
    state?.operation === "update" &&
    state.args.draft !== true &&
    state.args.data?._status == null &&
    state.args.data?.deletedAt === undefined &&
    (isLive(live, true) ||
      (latest._status === "draft" && latest.updatedAt !== live.updatedAt))
  ) {
    refuseContent(req, slug, [
      {
        path: "_status",
        message: "Save as draft or explicitly choose a publication status.",
      },
    ]);
  }

  if (
    isSiteEditor(user) &&
    isLive(live, drafts) &&
    oldLanguages.includes("fa")
  ) {
    const draftOnly =
      drafts &&
      state?.args.draft === true &&
      data._status !== "published" &&
      !data.deletedAt;
    if (
      !draftOnly &&
      (data.deletedAt ||
        data._status === "draft" ||
        !items(next.languages).includes("fa"))
    )
      forbid();
  }
  if (
    slug === "media" &&
    next.decorative !== undefined &&
    Boolean(next.decorative) !== Boolean(live.decorative) &&
    !canApprove(user)
  )
    forbid();
  return next;
};

export async function publicationIssues(
  req: PayloadRequest,
  collection: CollectionSlug,
  doc: ContentData,
  locale: LocaleCode,
  defaultLocale: LocaleCode,
): Promise<ContentIssue[]> {
  const references = await resolveReferences(req, collection, doc);
  return [
    ...contentIssues(req.payload, collection, doc, locale),
    ...references.issues,
    ...(collection === "media" ? mediaFieldIssues(doc, locale) : []),
    ...(await publicationMediaIssues(
      req,
      references.found,
      locale,
      defaultLocale,
    )),
  ];
}

export const checkPublication: CollectionAfterChangeHook = async ({
  collection,
  doc,
  req,
}) => {
  const slug = collection.slug;
  if (!usesLanguages(slug)) return doc;
  const state = writeState(req);
  const drafts = hasDrafts(req, slug);
  const { live: before } = snapshotOf(req, doc.id);
  const live = await mainRow(req, slug, doc.id);
  const version = await latestVersion(req, slug, doc.id);
  const latest = version?.doc ?? live;
  const defaultLocale = await siteLanguage(req, live);

  // A draft save may update the latest version, never a published main row.
  const savedDraft = drafts && (state?.restoring || latest._status === "draft");
  if (savedDraft) {
    const structural = contentIssues(req.payload, slug, latest, defaultLocale, {
      draft: true,
    });
    if (structural.length) refuseContent(req, slug, structural);
    const approvals = { ...approvalsOf(latest) };
    if (
      approvals.fa &&
      approvals.fa.fingerprint !== fingerprint(req.payload, slug, latest, "fa")
    ) {
      delete approvals.fa;
      if (!version) rejectChangedContent();
      await storeVersionApprovals(req, slug, version, approvals);
    }
    if (
      (state?.restoring || state?.args.draft === true) &&
      (isLive(before, true) || isLive(live, true)) &&
      !isDeepStrictEqual(await mainRow(req, slug, doc.id), before)
    ) {
      refuseContent(req, slug, [
        {
          path: "_status",
          message: "A draft cannot change published content.",
        },
      ]);
    }
    return doc;
  }
  if (!isLive(live, drafts)) return doc;

  const languages = checkSelectedLanguages(req, slug, live, defaultLocale);
  const approved = { ...approvalsOf(live) };
  for (const locale of languages) {
    const hash = fingerprint(req.payload, slug, live, locale);
    if (locale === "en") {
      approved.en = approval(req, hash);
    } else if (
      approved.fa?.fingerprint !== hash ||
      (slug === "media" &&
        before.decorative === true &&
        live.decorative !== true)
    ) {
      const confirmation = state?.args.data?.confirmLanguages;
      const confirmed =
        !drafts &&
        canApprove(req.user as AccessUser) &&
        Array.isArray(confirmation) &&
        confirmation.length === 1 &&
        confirmation[0] === "fa";
      if (confirmed) approved.fa = approval(req, hash);
      else delete approved.fa;
    }
  }
  if (!languages.includes("fa")) delete approved.fa;

  const savedVersion = version
    ? await storeVersionApprovals(req, slug, version, approved)
    : undefined;
  const stored = await storeLiveApprovals(req, slug, live, approved);
  for (const locale of languages) {
    const issues = await publicationIssues(
      req,
      slug,
      stored,
      locale,
      defaultLocale,
    );
    const hash = fingerprint(req.payload, slug, stored, locale);
    if (approvalsOf(stored)[locale]?.fingerprint !== hash) {
      issues.push({
        path: "languages",
        message: "Approve the current Persian text before publishing.",
      });
    }
    if (issues.length) refuseContent(req, slug, issues, locale);
    if (
      savedVersion &&
      fingerprint(req.payload, slug, savedVersion, locale) !== hash
    )
      rejectChangedContent();
  }
  if (slug === "media") {
    const issues = await ensureMediaStillUsable(req, stored, defaultLocale);
    if (issues.length) refuseContent(req, slug, issues);
  }
  return { ...doc, languages };
};

export const protectRemoval: CollectionBeforeDeleteHook = async ({
  collection,
  id,
  req,
}) => {
  const user = req.user as AccessUser;
  if (isApiToken(user)) forbid();
  const slug = collection.slug;
  const { live } = snapshotOf(req, id);
  const defaultLocale = await siteLanguage(req, live);
  if (
    isSiteEditor(user) &&
    ((slug === "pages" && live.template !== "standard") ||
      (isLive(live, hasDrafts(req, slug)) &&
        languagesOf(live, defaultLocale).includes("fa")))
  )
    forbid();
  const site = extractID(live.site);
  if (
    (slug === "media" || slug === "categories") &&
    site != null &&
    (await referencedByContent(req, slug, id, site))
  ) {
    throw new APIError(
      "This record is still used by content.",
      409,
      undefined,
      true,
    );
  }
};

export const abortInvalidBulk = async ({
  result,
  req,
}: {
  result: unknown;
  req: PayloadRequest;
}) => {
  if (
    result &&
    typeof result === "object" &&
    "errors" in result &&
    Array.isArray(result.errors) &&
    result.errors.length
  ) {
    try {
      const db = await writeDatabase(req);
      await db.execute(sql`SELECT 1`);
    } catch {
      throw new APIError(NOT_COMPLETED, 409, undefined, true);
    }
    const details = result.errors
      .filter((error) => error.isPublic === true)
      .map(({ id, message }) => ({ id, message }));
    throw new APIError(
      "No records were changed because the bulk operation was refused.",
      400,
      { errors: details },
      true,
    );
  }
  return result;
};
