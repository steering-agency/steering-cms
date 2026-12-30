import { APIError, type CollectionBeforeOperationHook } from "payload";

export const SINGLE_LANGUAGE_REFUSED =
  "Publishing a single language is not supported. Publish the whole document.";

/**
 * Payload can publish one language on its own (`publishSpecificLocale`), which
 * leaves the live document and its latest version telling different stories.
 * Refused for REST, the Local API and the admin alike.
 */
export const refuseSingleLanguagePublish: CollectionBeforeOperationHook = ({
  args,
  operation,
  req,
}) => {
  // The bulk update endpoint drops the parameter instead of passing it on.
  const wanted =
    (args as { publishSpecificLocale?: unknown }).publishSpecificLocale ??
    req.query?.publishSpecificLocale;
  if ((operation === "create" || operation === "update") && wanted) {
    throw new APIError(SINGLE_LANGUAGE_REFUSED, 400, undefined, true);
  }
  return args;
};
