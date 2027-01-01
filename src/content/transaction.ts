import { sql, type PostgresAdapter } from "@payloadcms/db-postgres";
import { APIError, type PayloadRequest } from "payload";

export async function writeDatabase(req: PayloadRequest) {
  const adapter = req.payload.db as unknown as PostgresAdapter;
  const id = await req.transactionID;
  const db = id === undefined ? undefined : adapter.sessions[id]?.db;
  if (!db)
    throw new APIError("This change requires a database transaction.", 409);
  return db;
}

/** A shared site lock for publication and changes to records it depends on. */
export async function lockPublicationSite(req: PayloadRequest, site: number) {
  const db = await writeDatabase(req);
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('cms-publication'), ${site}::integer)`,
  );
}

export async function lockPublicationDocument(
  req: PayloadRequest,
  collection: string,
  id: number | string,
) {
  const db = await writeDatabase(req);
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${`cms-publication:${collection}`}), ${id}::integer)`,
  );
}

/** Endpoints run their read, lock and write under one transaction. */
export async function inTransaction<T>(
  req: PayloadRequest,
  run: () => Promise<T>,
): Promise<T> {
  const incoming = await req.transactionID;
  if (incoming != null) return run();
  const id = await req.payload.db.beginTransaction();
  if (id == null)
    throw new APIError("Could not start a database transaction.", 409);
  req.transactionID = Promise.resolve(id);
  try {
    const result = await run();
    await req.payload.db.commitTransaction(id);
    return result;
  } catch (error) {
    await req.payload.db.rollbackTransaction(id);
    throw error;
  } finally {
    delete req.transactionID;
  }
}
