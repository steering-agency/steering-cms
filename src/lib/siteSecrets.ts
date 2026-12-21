import type { Payload } from "payload";

export type SiteSecrets = {
  id: number | string;
  slug: string;
  active: boolean;
  previewUrl: string | null;
  revalidateUrl: string | null;
  previewSecret: string | null;
  revalidateSecret: string | null;
};

/**
 * The ONLY reader of the restricted Site fields. `overrideAccess: true` skips
 * field-level access, so the result must never be placed in a response body,
 * a job input or a log line.
 */
export async function getSiteSecrets(
  payload: Payload,
  siteId: number | string,
): Promise<SiteSecrets | null> {
  try {
    const site = await payload.findByID({
      collection: "sites",
      id: siteId,
      depth: 0,
      overrideAccess: true,
    });
    return {
      id: site.id,
      slug: site.slug,
      active: site.active !== false,
      previewUrl: site.previewUrl ?? null,
      revalidateUrl: site.revalidateUrl ?? null,
      previewSecret: site.previewSecret ?? null,
      revalidateSecret: site.revalidateSecret ?? null,
    };
  } catch {
    return null;
  }
}
