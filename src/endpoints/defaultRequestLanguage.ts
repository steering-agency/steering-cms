/**
 * The language of a REST request. One that names no content language, or one
 * the CMS does not have, is in the default language: Payload does this itself
 * only while field fallback is on. A requested fallback language is ignored.
 */
import type { Endpoint, PayloadRequest, SanitizedConfig } from "payload";
import { defaultLocaleOf, isLocaleCode } from "@/lib/locales";

function setLanguage(req: PayloadRequest): void {
  const locale = req.locale as string | null | undefined;
  if (locale !== "all" && !isLocaleCode(locale)) {
    req.locale = defaultLocaleOf(req.payload.config);
  }
  // Some operations read this before any hook of theirs runs.
  req.fallbackLocale = false as never;
}

const inALanguage = (endpoint: Endpoint): Endpoint => ({
  ...endpoint,
  handler: (req) => {
    setLanguage(req);
    return endpoint.handler(req);
  },
});

/**
 * Wraps the handlers, not the operations: some operations read the language
 * before any hook of theirs runs. Applied to the finished config, after every
 * endpoint is in place. GraphQL is switched off.
 */
export function applyDefaultRequestLanguage(config: SanitizedConfig): void {
  config.endpoints = config.endpoints.map(
    inALanguage,
  ) as SanitizedConfig["endpoints"];
  for (const collection of config.collections) {
    if (collection.endpoints !== false) {
      collection.endpoints = collection.endpoints.map(inALanguage);
    }
  }
}
