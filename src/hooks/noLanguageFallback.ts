import type { CollectionBeforeOperationHook } from "payload";

/**
 * An empty field is never filled from another language, even when the caller
 * asks. The configuration only switches the default fallback off: a
 * `fallback-locale` in the address or the body, or `fallbackLocale` through the
 * Local API, would still be followed. A read that takes the language before
 * this hook runs is covered by `readOwnLanguageOnly`.
 */
export const noLanguageFallback: CollectionBeforeOperationHook = ({
  args,
  req,
}) => {
  req.fallbackLocale = false as never;
  return args;
};
