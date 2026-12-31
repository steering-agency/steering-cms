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
  type BaseDatabaseAdapter,
  type CollectionAfterOperationHook,
  type CollectionBeforeOperationHook,
  type CollectionBeforeValidateHook,
  type PayloadRequest,
  type Plugin,
} from "payload";

export const NOT_COMPLETED =
  "The database could not complete this change. Check the documents before trying again.";

type TransactionID = number | string;
type Outcome = "committed" | "rolledBack" | "unknown";
type Cleanup = (outcome: Outcome) => Promise<void>;

const pending = new WeakMap<
  BaseDatabaseAdapter,
  Map<TransactionID, Cleanup[]>
>();

/** Storage cleanup belongs to the outermost database transaction. */
export async function afterTransaction(req: PayloadRequest, cleanup: Cleanup) {
  const id = await req.transactionID;
  if (id == null) throw new APIError(NOT_COMPLETED, 409, undefined, true);
  const db = req.payload.db;
  let transactions = pending.get(db);
  if (!transactions) pending.set(db, (transactions = new Map()));
  let callbacks = transactions.get(id);
  if (!callbacks) transactions.set(id, (callbacks = []));
  callbacks.push(cleanup);
}

async function finish(
  db: BaseDatabaseAdapter,
  id: TransactionID,
  outcome: Outcome,
) {
  const transactions = pending.get(db);
  const callbacks = transactions?.get(id);
  transactions?.delete(id);
  if (!callbacks) return;
  for (const cleanup of callbacks) {
    try {
      await cleanup(outcome);
    } catch (err) {
      db.payload.logger.error(
        { err, outcome },
        "Media transaction cleanup failed.",
      );
    }
  }
}

function commitFailure(error: unknown): Outcome {
  const fault = error as { code?: string; cause?: { code?: string } };
  const code = fault?.cause?.code ?? fault?.code ?? "";
  // A constraint or transaction error returned by Postgres confirms rollback.
  // Losing the connection during COMMIT does not tell us which row survived.
  return /^(22|23|25|40)[0-9A-Z]{3}$/.test(code) ? "rolledBack" : "unknown";
}

/** Fails a commit that would not store anything, whatever caused it. */
export function strictCommits(
  adapter: ReturnType<typeof postgresAdapter>,
): ReturnType<typeof postgresAdapter> {
  return {
    ...adapter,
    init: (args) => {
      const db = adapter.init(args);
      const commit = db.commitTransaction;
      const rollback = db.rollbackTransaction;
      db.rollbackTransaction = async (incoming) => {
        const id = await incoming;
        if (id === undefined || !db.sessions[id]) return;
        try {
          await rollback.call(db, id);
        } finally {
          await finish(db, id, "rolledBack");
        }
      };
      db.commitTransaction = async (incoming) => {
        const id = await incoming;
        if (id !== undefined && db.sessions[id]) {
          try {
            await db.sessions[id].db.execute(sql`SELECT 1`);
          } catch {
            await db.rollbackTransaction(id);
            throw new APIError(NOT_COMPLETED, 409, undefined, true);
          }
          try {
            await commit.call(db, id);
          } catch (error) {
            await finish(db, id, commitFailure(error));
            throw error;
          }
          await finish(db, id, "committed");
          return;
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
