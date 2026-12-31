import {
  APIError,
  type CollectionAfterChangeHook,
  type CollectionBeforeChangeHook,
} from "payload";
import { isSiteEditor, type AccessUser } from "@/access/roles";
import { extractID } from "@/lib/extractID";
import { siteID } from "@/hooks/uniqueSlugs";
import { OTHER_SITE_VERSION, SITE_FIXED } from "@/hooks/keepSite";
import { NOT_ALLOWED, refuseContent } from "./errors";
import { resolveReferences } from "./references";
import { hasDrafts, latestRow, singleton } from "./state";
import { lockPublicationSite } from "./transaction";
import { snapshotOf, writeState } from "./writeState";

export const protectOwnership: CollectionBeforeChangeHook = async ({
  collection,
  data,
  originalDoc,
  req,
}) => {
  const state = writeState(req);
  const { live } = snapshotOf(req, originalDoc?.id);
  const held = extractID(live.site);
  const site = siteID(data.site ?? held);
  if (site === null || (originalDoc?.id && held === null)) {
    refuseContent(req, collection.slug, [
      { path: "site", message: "Choose a site for this record." },
    ]);
  }
  if (held !== null && (data.site === null || String(site) !== String(held))) {
    if (state?.restoring)
      throw new APIError(OTHER_SITE_VERSION, 409, undefined, true);
    refuseContent(req, collection.slug, [
      { path: "site", message: SITE_FIXED },
    ]);
  }
  await lockPublicationSite(req, site);
  const checked = await req.payload.db.findOne({
    collection: "sites",
    where: { id: { equals: site } },
    select: { id: true },
    req,
  });
  if (!checked)
    refuseContent(req, collection.slug, [
      { path: "site", message: "Choose an existing site." },
    ]);

  const slug = collection.slug;
  if (
    singleton(slug) ||
    (slug === "pages" && data.template && data.template !== "standard")
  ) {
    const template =
      slug === "pages" ? [{ template: { equals: data.template } }] : [];
    const notCurrent = originalDoc?.id
      ? [{ id: { not_equals: originalDoc.id } }]
      : [];
    const { totalDocs } = await req.payload.db.count({
      collection: slug,
      where: { and: [{ site: { equals: site } }, ...template, ...notCurrent] },
      req,
    });
    if (totalDocs) {
      refuseContent(req, slug, [
        {
          path: slug === "pages" ? "template" : "site",
          message: "This site already has a record of this type.",
        },
      ]);
    }
  }
  if (
    originalDoc?.id &&
    slug === "pages" &&
    data.template !== undefined &&
    data.template !== (live.template ?? "standard")
  ) {
    refuseContent(req, slug, [
      { path: "template", message: "A page's template cannot be changed." },
    ]);
  }
  if (
    originalDoc?.id &&
    slug === "categories" &&
    data.kind != null &&
    data.kind !== live.kind
  ) {
    refuseContent(req, slug, [
      { path: "kind", message: "A category's kind cannot be changed." },
    ]);
  }
  if (
    isSiteEditor(req.user as AccessUser) &&
    slug === "pages" &&
    live.template &&
    live.template !== "standard" &&
    (data.deletedAt ||
      (state?.args.draft !== true && state?.args.data?._status === "draft"))
  ) {
    throw new APIError(NOT_ALLOWED, 403, undefined, true);
  }
  return data;
};

export const protectReferences: CollectionAfterChangeHook = async ({
  collection,
  doc,
  req,
}) => {
  const value = hasDrafts(req, collection.slug)
    ? await latestRow(req, collection.slug, doc.id)
    : doc;
  const issues = (await resolveReferences(req, collection.slug, value)).issues;
  if (issues.length) refuseContent(req, collection.slug, issues);
  return doc;
};
