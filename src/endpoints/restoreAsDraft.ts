/**
 * A restore that never changes the live page. Payload's own endpoint publishes
 * the restored version at once unless the caller asks for a draft.
 */
import {
  APIError,
  headersWithCors,
  parseParams,
  restoreVersionOperation,
  type CollectionBeforeOperationHook,
  type CollectionSlug,
  type Endpoint,
  type SanitizedConfig,
} from "payload";

export const DRAFT_ONLY = "A version can only be restored as a draft.";

/**
 * Replaces `POST /versions/:id`. Access checks stay on, and whatever the client
 * says about `draft` is never read.
 */
export const restoreAsDraft: Endpoint = {
  method: "post",
  path: "/versions/:id",
  // Names this endpoint where its handler has been wrapped.
  custom: { restoresAsDraft: true },
  handler: async (req) => {
    const { collection, id } = req.routeParams as {
      collection: CollectionSlug;
      id: string;
    };
    const { depth, populate } = parseParams(req.query);
    const result = await restoreVersionOperation({
      id,
      collection: req.payload.collections[collection],
      depth,
      draft: true,
      populate,
      req,
    });
    return Response.json(
      { ...result, message: req.t("version:restoredSuccessfully") },
      {
        status: 200,
        headers: headersWithCors({ headers: new Headers(), req }),
      },
    );
  },
};

/** Covers every other way in, such as the Local API, which passes no `draft`. */
export const draftRestoresOnly: CollectionBeforeOperationHook = ({
  args,
  operation,
}) => {
  if (
    operation === "restoreVersion" &&
    (args as { draft?: unknown }).draft !== true
  ) {
    throw new APIError(DRAFT_ONLY, 400, undefined, true);
  }
  return args;
};

/**
 * Applied to the finished config, so that a collection given drafts later is
 * covered without anyone having to remember it.
 */
export function applySafeRestore(config: SanitizedConfig): void {
  for (const collection of config.collections) {
    if (!collection.versions?.drafts) continue;
    // Ahead of Payload's own endpoint: the first match answers.
    if (collection.endpoints !== false) {
      collection.endpoints.unshift(restoreAsDraft);
    }
    collection.hooks.beforeOperation.push(draftRestoresOnly);
  }
}
