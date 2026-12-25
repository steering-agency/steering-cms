import type { GeneratePreviewURL } from "payload";
import { env } from "@/env";
import { extractID } from "@/lib/extractID";
import { getSiteSecrets } from "@/lib/siteSecrets";
import { createPreviewToken } from "@/lib/preview/token";

export function buildAdminPreview(collection: string): GeneratePreviewURL {
  return async (doc, { req, locale }) => {
    if (!req.user) return null;
    const siteId = extractID(doc.site);
    if (siteId === null) return null;
    const id = doc.id;
    if (typeof id !== "number" && typeof id !== "string") return null;

    try {
      await req.payload.findByID({
        collection: collection as never,
        id,
        draft: true,
        depth: 0,
        overrideAccess: false,
        user: req.user,
        req,
      });
    } catch {
      return null;
    }

    const secrets = await getSiteSecrets(req.payload, siteId);
    if (!secrets?.active || !secrets.previewUrl || !secrets.previewSecret) {
      return null;
    }

    const slug = typeof doc.slug === "string" ? doc.slug : null;
    const token = createPreviewToken(
      {
        v: 1,
        site: secrets.slug,
        collection,
        id,
        slug,
        locale: locale ?? null,
        exp: Math.floor(Date.now() / 1000) + env.PREVIEW_TOKEN_TTL_SECONDS,
      },
      secrets.previewSecret,
    );

    const base = secrets.previewUrl.replace(/\/$/, "");
    return `${base}/api/preview?token=${encodeURIComponent(token)}`;
  };
}
