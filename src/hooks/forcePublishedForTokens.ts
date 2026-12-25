import type { CollectionBeforeOperationHook } from "payload";
import { isApiToken, type AccessUser } from "@/access/roles";

export const TOKEN_MAX_LIMIT = 100;
export const TOKEN_MAX_DEPTH = 2;

type ReadArgs = {
  currentDepth?: number;
  depth?: number;
  limit?: number;
  pagination?: boolean;
};

/**
 * API tokens never see drafts, even with `?draft=true`, and cannot ask for
 * unbounded or deeply populated results. Needed on every collection a token
 * can read.
 */
export const forcePublishedForTokens: CollectionBeforeOperationHook = ({
  args,
  operation,
  req,
}) => {
  if (!isApiToken(req.user as AccessUser)) return args;
  // Payload reports find, findByID and version reads as "read".
  if (operation !== "read" && operation !== "readDistinct") return args;

  const { currentDepth, depth, limit, pagination } = args as ReadArgs;
  const next = { ...args, draft: false } as typeof args & ReadArgs;
  // Relationship population is Payload's own query for the ids on an already
  // capped result. Limiting it would silently drop related documents.
  if (currentDepth !== undefined) return next;

  if (depth !== undefined && !(Number(depth) <= TOKEN_MAX_DEPTH)) {
    next.depth = TOKEN_MAX_DEPTH;
  }
  // `limit=0` means everything, and so does no limit on a distinct query.
  const unbounded = operation === "readDistinct" && limit === undefined;
  const excessive =
    limit !== undefined && !(limit > 0 && limit <= TOKEN_MAX_LIMIT);
  if (unbounded || excessive) next.limit = TOKEN_MAX_LIMIT;
  if (pagination === false) next.pagination = true;
  return next;
};
