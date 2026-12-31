import {
  APIError,
  type CollectionBeforeOperationHook,
  type CollectionBeforeReadHook,
} from "payload";
import { isApiToken, type AccessUser } from "@/access/roles";
import { tokenSiteId } from "@/access/siteScope";
import { approvalsOf, fingerprint } from "./approvals";
import { localized, walkContent } from "./fields";
import { preservesLegacyEnglish } from "./legacyEnglish";
import { mediaFieldIssues } from "./mediaSafety";
import { siteLanguage } from "./publication";
import {
  hasDrafts,
  isLive,
  languagesOf,
  mainRow,
  usesLanguages,
} from "./state";
import { contentIssues } from "./validation";
import { items, object } from "./values";
import { LOCALE_CODES, type LocaleCode } from "@/lib/locales";

const allowed = new Set([
  "id",
  "site",
  "_status",
  "languages",
  "template",
  "kind",
  "order",
  "category",
  "createdAt",
  "updatedAt",
  "publishedAt",
  "_order",
]);

const queryRefusal = () =>
  new APIError(
    "This field is unavailable in website token queries.",
    400,
    undefined,
    true,
  );

export function checkTokenQuery(
  where: unknown,
  sort: unknown,
  field: unknown,
  slugAllowed: boolean,
) {
  const accepts = (key: unknown) =>
    typeof key === "string" &&
    (allowed.has(key) || (key === "slug" && slugAllowed));
  const visit = (query: unknown) => {
    for (const [key, value] of Object.entries(object(query))) {
      if (key.toLowerCase() === "and" || key.toLowerCase() === "or") {
        if (!Array.isArray(value)) throw queryRefusal();
        value.forEach(visit);
      } else if (!accepts(key)) throw queryRefusal();
    }
  };
  visit(where);
  const order = typeof sort === "string" ? sort.split(",") : items(sort);
  if (
    order.some(
      (key) => typeof key !== "string" || !accepts(key.replace(/^-/, "")),
    )
  )
    throw queryRefusal();
  if (field !== undefined && !accepts(field)) throw queryRefusal();
}

export const enforceTokenQuery: CollectionBeforeOperationHook = async ({
  args,
  operation,
  req,
}) => {
  if (!isApiToken(req.user as AccessUser)) return args;
  if (operation === "countVersions") throw new APIError("Forbidden", 403);
  if (!["read", "readDistinct", "count"].includes(operation))
    throw new APIError("Forbidden", 403);

  const query = args as {
    where?: unknown;
    sort?: unknown;
    field?: unknown;
    currentDepth?: number;
  };
  const site = tokenSiteId(req.user as AccessUser);
  const locale = await siteLanguage(req, { site });
  if (query.currentDepth === undefined) {
    checkTokenQuery(
      query.where,
      query.sort,
      query.field,
      req.locale === locale,
    );
  }
  return { ...args, draft: false, trash: false, overrideAccess: false };
};

export const maskTokenRead: CollectionBeforeReadHook = async ({
  collection,
  doc,
  req,
}) => {
  if (!isApiToken(req.user as AccessUser)) return doc;
  const slug = collection.slug;
  delete doc.approvals;
  delete doc.updatedBy;
  if (!usesLanguages(slug)) return doc;

  const stored = await mainRow(req, slug, doc.id);
  const defaultLocale = await siteLanguage(req, stored);
  const scoped =
    String(tokenSiteId(req.user as AccessUser)) === String(stored.site);
  // Payload may have selected this row before a concurrent publication committed.
  // Use the exact locale values whose approval we checked, keyed by stable row IDs.
  const liveValues = new Map<string, unknown>();
  walkContent(req.payload, collection.flattenedFields, stored, {
    field: ({ field, key, value }) => {
      if (localized(field)) liveValues.set(key, value);
    },
  });
  const visible: LocaleCode[] = [];
  if (scoped && isLive(stored, hasDrafts(req, slug))) {
    for (const locale of languagesOf(stored, defaultLocale)) {
      if (
        locale === "fa" &&
        approvalsOf(stored).fa?.fingerprint !==
          fingerprint(req.payload, slug, stored, locale)
      )
        continue;
      if (slug === "media" && mediaFieldIssues(stored, locale).length) continue;
      const issues = contentIssues(req.payload, slug, stored, locale);
      if (
        !issues.length ||
        (locale === "en" &&
          (await preservesLegacyEnglish(req, slug, stored, issues)))
      )
        visible.push(locale);
    }
  }
  const missing = LOCALE_CODES.filter((locale) => !visible.includes(locale));
  doc.languages = visible;

  walkContent(req.payload, collection.flattenedFields, doc, {
    field: ({ field, key, data }) => {
      if (!localized(field)) return;
      if (field.name === "credit" && slug === "media") {
        delete data[field.name];
        return;
      }
      if (!Object.hasOwn(data, field.name)) return;
      const hidden =
        slug === "media" && stored.decorative === true && field.name === "alt"
          ? LOCALE_CODES
          : missing;
      const exact = object(liveValues.get(key));
      data[field.name] = Object.fromEntries(
        LOCALE_CODES.map((locale) => [
          locale,
          hidden.includes(locale) ? null : (exact[locale] ?? null),
        ]),
      );
    },
  });
  const visibleLinks = (value: unknown): unknown[] =>
    items(value).filter((link) => object(link).visible !== false);
  if (slug === "navigation" && Array.isArray(doc.items)) {
    doc.items = visibleLinks(doc.items).map((link) =>
      Object.hasOwn(object(link), "children")
        ? { ...object(link), children: visibleLinks(object(link).children) }
        : link,
    );
  }
  if (slug === "footer" && Array.isArray(doc.columns)) {
    doc.columns = items(doc.columns).map((column) =>
      Object.hasOwn(object(column), "links")
        ? { ...object(column), links: visibleLinks(object(column).links) }
        : column,
    );
  }
  return doc;
};
