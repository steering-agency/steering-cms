/**
 * A record stays on the site it was created for, whoever asks: content, and an
 * API token, whose key would otherwise start reading another site. Restore is
 * covered too: a version from before a move would take the draft back.
 */
import {
  APIError,
  ValidationError,
  type CollectionBeforeValidateHook,
  type Plugin,
} from "payload";
import { extractID } from "@/lib/extractID";
import { SITE_OWNED } from "@/lib/siteOwned";

export const SITE_FIXED = "The site of a record cannot be changed.";

export const TOKEN_SITE_FIXED =
  "An API token cannot be moved to another site. Create a token for that site.";

export const OTHER_SITE_VERSION =
  "This version belongs to another site and cannot be restored.";

export const keepSite: CollectionBeforeValidateHook = async ({
  collection,
  data,
  operation,
  originalDoc,
  req,
}) => {
  const id = originalDoc?.id as number | string | undefined;
  if (operation !== "update" || id === undefined || data?.site === undefined) {
    return data;
  }
  // The main row, not the latest draft, says which site the document is on.
  const stored = (await req.payload.db.findOne({
    collection: collection.slug,
    where: { id: { equals: id } },
    req,
  })) as { site?: unknown } | null;
  const current = extractID(stored?.site);
  if (current === null || String(extractID(data.site)) === String(current)) {
    return data;
  }
  if (req.context.isRestoringVersion) {
    throw new APIError(OTHER_SITE_VERSION, 409, undefined, true);
  }
  throw new ValidationError(
    {
      collection: collection.slug,
      id,
      errors: [
        {
          path: "site",
          message:
            collection.slug === "api-tokens" ? TOKEN_SITE_FIXED : SITE_FIXED,
        },
      ],
    },
    req.t,
  );
};

/** Listed before `wholeBulkEdits`, whose hook has to stay the first one. */
export const fixedSite: Plugin = (config) => ({
  ...config,
  collections: (config.collections ?? []).map((collection) =>
    (SITE_OWNED as readonly string[]).includes(collection.slug)
      ? {
          ...collection,
          hooks: {
            ...collection.hooks,
            beforeValidate: [
              keepSite,
              ...(collection.hooks?.beforeValidate ?? []),
            ],
          },
        }
      : collection,
  ),
});
