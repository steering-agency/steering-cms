/**
 * What happens when a value that must be unique is not.
 *
 * Payload runs a bulk edit in one transaction and only collects each
 * document's error. So a document has to be refused before it is written, and
 * no database error may occur: that would end the transaction for the others.
 */
import {
  ValidationError,
  type CollectionAfterErrorHook,
  type CollectionAfterOperationHook,
  type CollectionBeforeOperationHook,
  type PayloadRequest,
} from "payload";

export const REDIRECT_TAKEN = "A redirect from this path already exists.";

/** Who claimed each value within the running bulk edit. */
type Claims = Map<string, number | string>;

export const isBulkEdit = (req: PayloadRequest): boolean =>
  req.context.uniqueClaims instanceof Map;

export const trackBulkEdit: CollectionBeforeOperationHook = ({
  args,
  operation,
  req,
}) => {
  if (!["create", "update", "restoreVersion"].includes(operation)) return args;
  delete req.context.uniqueConflict;
  if (operation === "update" && (args as { id?: unknown }).id === undefined) {
    req.context.uniqueClaims = new Map();
  } else {
    delete req.context.uniqueClaims;
  }
  return args;
};

/**
 * Documents of one bulk edit are written side by side, so none of them sees
 * what another is about to write. False if another one claimed a value first.
 */
export function claimInBulkEdit(
  req: PayloadRequest,
  keys: readonly string[],
  id: number | string,
): boolean {
  const claims = req.context.uniqueClaims as Claims | undefined;
  if (!claims) return true;
  if (keys.some((key) => (claims.get(key) ?? id) !== id)) return false;
  for (const key of keys) claims.set(key, id);
  return true;
}

/** Refuses a document that is already written, which must undo the write. */
export function rejectWritten(req: PayloadRequest, error: Error): never {
  req.context.uniqueConflict = error;
  throw error;
}

/**
 * Safety net: a bulk edit would otherwise commit a document it rejected after
 * writing it. Fails the whole edit instead.
 */
export const abortOnConflict: CollectionAfterOperationHook = ({
  operation,
  req,
  result,
}) => {
  if (operation === "update") {
    delete req.context.uniqueClaims;
    const conflict = req.context.uniqueConflict;
    if (conflict) throw conflict;
  }
  return result;
};

type IndexError = {
  data?: { errors?: { path?: string; tableName?: string }[] };
};

/**
 * Turns a refusal by a unique index into the message editors know. Payload
 * would name the database column instead.
 */
export const uniqueIndexError: CollectionAfterErrorHook = ({
  collection,
  error,
}) => {
  const hits = (error as IndexError).data?.errors?.filter(
    (entry) => entry.tableName,
  );
  if (!hits?.length) return;
  let path: "from" | "slug";
  if (hits.some((hit) => hit.tableName === "redirects")) path = "from";
  else if (hits.some((hit) => /slug_?key/i.test(hit.path ?? ""))) path = "slug";
  else return;

  const message =
    path === "from"
      ? REDIRECT_TAKEN
      : "This slug is already used by another document of this site, in one of its languages.";
  const refusal = new ValidationError({
    collection: collection.slug,
    errors: [{ path, message }],
  });
  return {
    status: 400,
    response: {
      errors: [
        { name: refusal.name, message: refusal.message, data: refusal.data },
      ],
    },
  };
};
