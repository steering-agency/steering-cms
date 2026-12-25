/**
 * A change is reported as saved only if the database kept it.
 *
 * Postgres answers the commit of a failed transaction with a silent rollback,
 * and Payload skips the commit of a transaction it has already dropped. Either
 * way the request would succeed with data that was never stored.
 */
import { sql, type postgresAdapter } from "@payloadcms/db-postgres";
import {
  APIError,
  type CollectionAfterOperationHook,
  type CollectionBeforeOperationHook,
  type CollectionBeforeValidateHook,
  type PayloadRequest,
  type Plugin,
} from "payload";

export const NOT_COMPLETED =
  "The database could not complete this change. Check the documents before trying again.";

/** Fails a commit that would not store anything, whatever caused it. */
export function strictCommits(
  adapter: ReturnType<typeof postgresAdapter>,
): ReturnType<typeof postgresAdapter> {
  return {
    ...adapter,
    init: (args) => {
      const db = adapter.init(args);
      const commit = db.commitTransaction;
      db.commitTransaction = async (incoming) => {
        const id = await incoming;
        const session = id === undefined ? undefined : db.sessions[id]?.db;
        if (session) {
          let usable = true;
          try {
            await session.execute(sql`SELECT 1`);
          } catch {
            usable = false;
          }
          if (usable) return commit.call(db, id);
          await db.rollbackTransaction(id);
        }
        db.payload.logger.error(
          "A change was refused: its database transaction had failed.",
        );
        throw new APIError(NOT_COMPLETED, 409, undefined, true);
      };
      return db;
    },
  };
}

/**
 * Keeps nested operations from ending the request's transaction. Payload leaves
 * a transaction alone while its ID is a promise. It also copies the ID through
 * JSON while loading relationships and writes it back, which must not replace
 * the promise.
 */
function hold(req: PayloadRequest, id: number | string): void {
  let current: unknown = Object.assign(Promise.resolve(id), {
    toJSON: () => id,
  });
  Object.defineProperty(req, "transactionID", {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (value: unknown) => {
      if (value !== id) current = value;
    },
  });
}

function release(req: PayloadRequest, id: number | string): void {
  Object.defineProperty(req, "transactionID", {
    configurable: true,
    enumerable: true,
    writable: true,
    value: id,
  });
}

const noteBulkEdit: CollectionBeforeOperationHook = async ({
  args,
  operation,
  req,
}) => {
  if (operation === "update" && (args as { id?: unknown }).id === undefined) {
    req.context.bulkEdit = await req.transactionID;
  }
  return args;
};

// Held from the first document on, not earlier: Payload reports an error from
// here for that document, so the edit still reaches its release.
const holdForBulkEdit: CollectionBeforeValidateHook = ({ data, req }) => {
  const id = req.context.bulkEdit as number | string | undefined;
  if (id !== undefined && req.transactionID === id) hold(req, id);
  return data;
};

const releaseAfterBulkEdit: CollectionAfterOperationHook = ({
  operation,
  req,
  result,
}) => {
  const id = req.context.bulkEdit as number | string | undefined;
  if (operation === "update" && id !== undefined) {
    if (req.transactionID instanceof Promise) release(req, id);
    delete req.context.bulkEdit;
  }
  return result;
};

/**
 * A bulk edit writes its documents side by side in one transaction. If one of
 * them fails in the database, a nested read by another would make Payload drop
 * the transaction, and the rest would be written outside it, one by one. Holding
 * it means the whole edit is rolled back instead.
 */
export const wholeBulkEdits: Plugin = (config) => ({
  ...config,
  collections: (config.collections ?? []).map((collection) => ({
    ...collection,
    hooks: {
      ...collection.hooks,
      beforeOperation: [
        ...(collection.hooks?.beforeOperation ?? []),
        noteBulkEdit,
      ],
      beforeValidate: [
        holdForBulkEdit,
        ...(collection.hooks?.beforeValidate ?? []),
      ],
      // First, so that a later refusal rolls the transaction back.
      afterOperation: [
        releaseAfterBulkEdit,
        ...(collection.hooks?.afterOperation ?? []),
      ],
    },
  })),
});
