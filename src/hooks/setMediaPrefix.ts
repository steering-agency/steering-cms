import { randomBytes } from "node:crypto";
import type { CollectionBeforeOperationHook } from "payload";
import { env } from "@/env";
import { extractID } from "@/lib/extractID";

/**
 * Always overwrite the storage `prefix` with `<instance>/<siteSlug>`. The
 * `prefix` field is writable through REST, so a caller-supplied value is
 * never trusted.
 *
 * Payload 3.97.0 assigns `_objectKey` only for client uploads. Server uploads
 * leave it empty, so this hook mints a server-owned folder segment and keeps
 * it across file replacements.
 */
export const setMediaPrefix: CollectionBeforeOperationHook = async ({
  args,
  operation,
  req,
}) => {
  if (operation !== "create" && operation !== "update") return args;
  const a = args as {
    data?: Record<string, unknown>;
    id?: number | string;
    req: typeof req;
  };
  if (operation === "update" && !req.file) return args;

  let siteId = extractID(a.data?.site);
  let existingObjectKey: string | null = null;
  if (operation === "update") {
    const id = a.id;
    if (id !== undefined) {
      const existing = await req.payload.findByID({
        collection: "media",
        id,
        depth: 0,
        overrideAccess: true,
        req,
      });
      if (siteId === null) {
        siteId = extractID((existing as { site?: unknown }).site);
      }
      const stored = (existing as { _objectKey?: unknown })._objectKey;
      existingObjectKey = typeof stored === "string" && stored ? stored : null;
    }
  }
  if (siteId === null) return args;

  const site = await req.payload.findByID({
    collection: "sites",
    id: siteId,
    depth: 0,
    overrideAccess: true,
    req,
  });
  const incomingObjectKey =
    typeof a.data?._objectKey === "string" && a.data._objectKey
      ? a.data._objectKey
      : null;
  const objectKey =
    existingObjectKey ?? incomingObjectKey ?? randomBytes(16).toString("hex");
  const data = {
    ...(a.data ?? {}),
    prefix: `${env.instancePrefix}/${site.slug}`,
    _objectKey: objectKey,
  };
  return { ...args, data };
};
