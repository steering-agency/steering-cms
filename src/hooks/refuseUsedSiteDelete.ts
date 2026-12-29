/**
 * The multi-tenant plugin deletes everything a site owns after the site is
 * deleted. A site that still holds anything is therefore never deleted.
 */
import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import {
  APIError,
  type CollectionBeforeDeleteHook,
  type PayloadRequest,
} from "payload";
import { SITE_OWNED } from "@/lib/siteOwned";

/**
 * Locks the site's row until the delete commits. A record being added at the
 * same moment is then either counted here or refused by its foreign key.
 */
async function lockSite(req: PayloadRequest, id: number | string) {
  const adapter = req.payload.db as unknown as PostgresAdapter;
  const transactionID = await req.transactionID;
  const db = transactionID ? adapter.sessions?.[transactionID]?.db : undefined;
  if (db)
    await db.execute(sql`SELECT id FROM sites WHERE id = ${id} FOR UPDATE`);
}

export const refuseUsedSiteDelete: CollectionBeforeDeleteHook = async ({
  id,
  req,
}) => {
  await lockSite(req, id);
  const held: string[] = [];
  for (const collection of SITE_OWNED) {
    // Straight from the database: drafts count, and so does a disabled module.
    const { totalDocs } = await req.payload.db.count({
      collection,
      where: { site: { equals: id } },
      req,
    });
    if (totalDocs > 0) held.push(`${collection}: ${totalDocs}`);
  }
  if (held.length > 0) {
    throw new APIError(
      `This site still has content and cannot be deleted (${held.join(", ")}).`,
      409,
      undefined,
      true,
    );
  }
};
