import { isDeepStrictEqual } from "node:util";
import {
  APIError,
  saveVersion,
  type CollectionSlug,
  type Endpoint,
  type PayloadRequest,
} from "payload";
import { isSuperAdmin, isUser, type AccessUser } from "@/access/roles";
import { userSiteIds } from "@/access/siteScope";
import {
  rejectChangedContent,
  storeLiveApprovals,
  storeVersionApprovals,
} from "@/content/approvalStorage";
import { approvalsOf, fingerprint, localeEntries } from "@/content/approvals";
import { NOT_ALLOWED, refuseContent } from "@/content/errors";
import { localized, walkContent } from "@/content/fields";
import { resolveReferences } from "@/content/references";
import { canApprove } from "@/content/mediaSafety";
import {
  approval,
  publicationIssues,
  siteLanguage,
} from "@/content/publication";
import {
  hasDrafts,
  isLive,
  latestVersion,
  mainRow,
  usesLanguages,
} from "@/content/state";
import {
  inTransaction,
  lockPublicationDocument,
  lockPublicationSite,
} from "@/content/transaction";
import { object, type ContentData } from "@/content/values";
import { siteID } from "@/hooks/uniqueSlugs";

type LanguageScope = {
  collection: CollectionSlug;
  id: string;
  live: ContentData;
  current: ContentData;
  version: Awaited<ReturnType<typeof latestVersion>>;
};

async function languageScope(
  req: PayloadRequest,
  write: boolean,
): Promise<LanguageScope> {
  const user = req.user as AccessUser;
  if (!isUser(user) || (write && !canApprove(user)))
    throw new APIError(NOT_ALLOWED, 403);
  const { collection, id } = req.routeParams as {
    collection: CollectionSlug;
    id: string;
  };
  if (
    !usesLanguages(collection) ||
    !/^\d+$/.test(id) ||
    req.payload.collections[collection]?.config.admin.hidden === true
  ) {
    throw new APIError("Record not found.", 404);
  }
  let live = await mainRow(req, collection, id);
  const site = siteID(live.site);
  if (
    site === null ||
    live.deletedAt ||
    (!isSuperAdmin(user) &&
      !userSiteIds(user).some((allowed) => String(allowed) === String(site)))
  ) {
    throw new APIError("Record not found.", 404);
  }
  if (write) {
    await lockPublicationSite(req, site);
    await lockPublicationDocument(req, collection, id);
    live = await mainRow(req, collection, id);
    if (siteID(live.site) !== site || live.deletedAt)
      throw new APIError("Record not found.", 404);
  }
  const version = await latestVersion(req, collection, id);
  return {
    collection,
    id,
    live,
    current: version?.doc ?? live,
    version,
  };
}

async function writeLanguageDraft(
  req: PayloadRequest,
  scope: LanguageScope,
  doc: ContentData,
) {
  const { collection, id } = scope;
  const config = req.payload.collections[collection]!.config;
  await saveVersion({
    collection: config,
    id,
    autosave: false,
    docWithLocales: { ...doc, _status: "draft" },
    draft: true,
    operation: "update",
    payload: req.payload,
    req,
  });
}

async function state(req: PayloadRequest, scope: LanguageScope) {
  const { collection, current } = scope;
  const hash = fingerprint(req.payload, collection, current, "fa");
  const approval = approvalsOf(current).fa;
  const missing = await publicationIssues(
    req,
    collection,
    current,
    "fa",
    await siteLanguage(req, current),
  );
  const approved = approval?.fingerprint === hash && missing.length === 0;
  return {
    fingerprint: hash,
    complete: missing.length === 0,
    missing,
    approved,
    approvedBy: approved ? approval.approvedBy : null,
    approvedAt: approved ? approval.approvedAt : null,
  };
}

async function body(req: PayloadRequest): Promise<ContentData> {
  const data = object(await req.json?.());
  if (data.locale !== "fa")
    throw new APIError("Choose Persian for this action.", 400);
  return data;
}

const languageState: Endpoint = {
  method: "get",
  path: "/:id/language-state",
  handler: async (req) => {
    const locale = new URL(req.url ?? "http://localhost").searchParams.get(
      "locale",
    );
    if (locale !== "fa")
      throw new APIError("Choose Persian for this action.", 400);
    return Response.json(await state(req, await languageScope(req, false)), {
      headers: { "Cache-Control": "no-store" },
    });
  },
};

const approveLanguage: Endpoint = {
  method: "post",
  path: "/:id/approve-language",
  handler: (req) =>
    inTransaction(req, async () => {
      const data = await body(req);
      const scope = await languageScope(req, true);
      const review = await state(req, scope);
      if (data.fingerprint !== review.fingerprint)
        throw new APIError("Persian content changed. Review it again.", 409);
      if (!review.complete)
        refuseContent(req, scope.collection, review.missing, "fa");
      if (review.approved) return Response.json(review);
      const record = approval(req, review.fingerprint);
      const approvals = { ...approvalsOf(scope.current), fa: record };
      let stored: ContentData;
      if (scope.version?.doc._status === "draft") {
        stored = await storeVersionApprovals(
          req,
          scope.collection,
          scope.version,
          approvals,
        );
      } else if (hasDrafts(req, scope.collection)) {
        // Preserve the published version when there is no pending draft to approve.
        const copy = { ...scope.current, approvals, _status: "draft" };
        await writeLanguageDraft(req, scope, copy);
        const version = await latestVersion(req, scope.collection, scope.id);
        if (
          !version ||
          !isDeepStrictEqual(version.doc, {
            ...copy,
            updatedAt: version.doc.updatedAt,
          })
        )
          rejectChangedContent();
        stored = version.doc;
      } else {
        stored = await storeLiveApprovals(
          req,
          scope.collection,
          scope.live,
          approvals,
        );
      }
      if (
        hasDrafts(req, scope.collection) &&
        !isDeepStrictEqual(
          await mainRow(req, scope.collection, scope.id),
          scope.live,
        )
      )
        rejectChangedContent();
      const finalReview = await state(req, { ...scope, current: stored });
      if (
        !finalReview.approved ||
        finalReview.fingerprint !== review.fingerprint
      )
        rejectChangedContent();
      return Response.json(finalReview);
    }),
};

const revertLanguage: Endpoint = {
  method: "post",
  path: "/:id/revert-language",
  handler: (req) =>
    inTransaction(req, async () => {
      await body(req);
      const scope = await languageScope(req, true);
      const { collection, live } = scope;
      if (
        !hasDrafts(req, collection) ||
        !isLive(live, true) ||
        !Array.isArray(live.languages) ||
        !live.languages.includes("fa")
      ) {
        throw new APIError(
          "There is no live Persian version to return to.",
          409,
        );
      }
      const fields =
        req.payload.collections[collection]!.config.flattenedFields;
      const translations = new Map(
        localeEntries(req.payload, fields, live, "fa"),
      );
      const doc = structuredClone(scope.current);
      walkContent(req.payload, fields, doc, {
        field: ({ field, value, data, key }) => {
          if (localized(field) && field.name !== "slugKey") {
            data[field.name] = {
              ...object(value),
              fa: translations.get(key) ?? null,
            };
          }
        },
      });
      const approvals = { ...approvalsOf(doc) };
      const liveApproval = approvalsOf(live).fa;
      if (
        liveApproval &&
        liveApproval.fingerprint ===
          fingerprint(req.payload, collection, doc, "fa")
      ) {
        approvals.fa = liveApproval;
      } else {
        delete approvals.fa;
      }
      const issues = (await resolveReferences(req, collection, doc)).issues;
      if (issues.length) refuseContent(req, collection, issues, "fa");
      await writeLanguageDraft(req, scope, {
        ...doc,
        approvals,
        updatedBy: req.user!.id,
      });
      return Response.json(
        await state(req, { ...scope, current: { ...doc, approvals } }),
      );
    }),
};

export const languageActions = [languageState, approveLanguage, revertLanguage];
