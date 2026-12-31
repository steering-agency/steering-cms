/**
 * Payload keeps the newest versions of a document and deletes the rest, so
 * enough later drafts or restores would push the published one out of history.
 * The newest published version is never deleted.
 */
import type { postgresAdapter } from "@payloadcms/db-postgres";
import type { Where } from "payload";

/** One under the limit of 50, which leaves room for the protected version. */
export const VERSIONS_PER_DOC = 49;

export function keepPublishedVersion(
  adapter: ReturnType<typeof postgresAdapter>,
): ReturnType<typeof postgresAdapter> {
  return {
    ...adapter,
    init: (args) => {
      const db = adapter.init(args);
      const remove = db.deleteVersions;
      db.deleteVersions = async (incoming) => {
        const { collection, req, where } = incoming;
        const { parent, updatedAt } = where as Where;
        // Only pruning names a cut-off time. Deleting a document removes all of
        // its versions.
        if (
          !collection ||
          !db.payload.collections[collection]?.config.versions?.drafts ||
          !parent ||
          !updatedAt
        ) {
          return remove.call(db, incoming);
        }
        const published = await db.findVersions({
          collection,
          req,
          where: {
            and: [{ parent }, { "version._status": { equals: "published" } }],
          },
          sort: "-updatedAt",
          limit: 1,
          pagination: false,
        });
        const keep = published.docs[0]?.id;
        return remove.call(db, {
          ...incoming,
          where:
            keep === undefined
              ? where
              : { and: [where as Where, { id: { not_equals: keep } }] },
        });
      };
      return db;
    },
  };
}
