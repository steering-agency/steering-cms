import { sql, type MigrateUpArgs } from "@payloadcms/db-postgres";
import type { CollectionSlug } from "payload";
import { publicationIssues, siteLanguage } from "@/content/publication";
import { SINGLETONS } from "@/content/state";
import { object, type ContentData } from "@/content/values";
import { extractID } from "@/lib/extractID";

const PUBLISHED_TABLES: [CollectionSlug, string][] = [
  ["pages", "pages"],
  ["posts", "posts"],
  ["projects", "projects"],
  ["media", "media"],
  ["site-settings", "site_settings"],
  ["navigation", "navigation"],
  ["footer", "footer"],
];

export async function backfillContentModel({
  db,
  payload,
  req,
}: MigrateUpArgs) {
  for (const [, table] of PUBLISHED_TABLES) {
    await db.execute(sql`
      INSERT INTO ${sql.identifier(`${table}_languages`)} ("order", "parent_id", "value")
      SELECT 1, id, 'en' FROM ${sql.identifier(table)}
    `);
  }

  for (const collection of SINGLETONS) {
    const sites = new Set<string>();
    for (let page = 1; ; page += 1) {
      const { docs } = await payload.db.find({
        collection,
        locale: "all",
        sort: "id",
        limit: 100,
        page,
        req,
      });
      for (const raw of docs) {
        const doc: ContentData = { ...object(raw), id: raw.id };
        const siteID = extractID(doc.site);
        if (
          siteID === null ||
          sites.has(String(siteID)) ||
          (await siteLanguage(req, doc)) !== "en"
        ) {
          throw new Error(
            `${collection} ${doc.id}: expected one record for an English-default site.`,
          );
        }
        sites.add(String(siteID));
        const issues = await publicationIssues(
          req,
          collection,
          doc,
          "en",
          "en",
        );
        if (issues.length) {
          const reasons = issues.map(
            ({ path, message }) => `${path}: ${message}`,
          );
          throw new Error(
            `${collection} ${doc.id} (site ${siteID}): ${reasons.join(", ")}`,
          );
        }
        await payload.db.updateOne({
          collection,
          id: raw.id,
          locale: "all",
          data: { _status: "published", updatedAt: doc.updatedAt },
          req,
          returning: false,
        });
        await payload.db.createVersion({
          collectionSlug: collection,
          autosave: false,
          parent: raw.id,
          versionData: { ...doc, _status: "published" },
          createdAt: String(doc.createdAt),
          updatedAt: String(doc.updatedAt),
          req,
          returning: false,
        });
      }
      if (docs.length < 100) break;
    }
  }
}
