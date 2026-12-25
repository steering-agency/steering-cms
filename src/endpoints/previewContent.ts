import type { Endpoint, PayloadRequest } from "payload";
import { env } from "@/env";
import { extractID } from "@/lib/extractID";
import { stripRestrictedSiteFields } from "@/lib/redactSite";
import { getSiteSecrets } from "@/lib/siteSecrets";
import { decodePreviewClaims, verifyPreviewToken } from "@/lib/preview/token";

const unauthorized = () =>
  Response.json(
    { error: "Unauthorized" },
    {
      status: 401,
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    },
  );

const notFound = () =>
  Response.json(
    { error: "Not found" },
    {
      status: 404,
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    },
  );

function allowedCollection(
  slug: string,
): slug is "pages" | "posts" | "projects" {
  if (slug === "pages" || slug === "posts") return true;
  if (slug === "projects") return env.CMS_EXTENSIONS.includes("projects");
  return false;
}

export const previewContent: Endpoint = {
  path: "/preview-content/:collection/:id",
  method: "get",
  handler: async (req: PayloadRequest) => {
    const collection = String(req.routeParams?.collection ?? "");
    const id = String(req.routeParams?.id ?? "");
    if (!allowedCollection(collection) || !id) return notFound();

    const token = req.headers.get("x-preview-token");
    if (!token) return unauthorized();

    const unverified = decodePreviewClaims(token);
    if (!unverified?.site) return unauthorized();

    const sites = await req.payload.find({
      collection: "sites",
      where: { slug: { equals: unverified.site } },
      depth: 0,
      limit: 1,
      overrideAccess: true,
    });
    const site = sites.docs[0];
    if (!site) return unauthorized();

    const secrets = await getSiteSecrets(req.payload, site.id);
    if (!secrets?.active || !secrets.previewSecret) return unauthorized();

    const claims = verifyPreviewToken(token, secrets.previewSecret);
    if (!claims) return unauthorized();

    const url = new URL(req.url ?? "http://localhost");
    const locale = url.searchParams.get("locale");
    if (
      claims.collection !== collection ||
      String(claims.id) !== String(id) ||
      (claims.locale ?? null) !== (locale ?? claims.locale ?? null)
    ) {
      return unauthorized();
    }
    if (locale && claims.locale && claims.locale !== locale) {
      return unauthorized();
    }

    let doc: unknown;
    try {
      doc = await req.payload.findByID({
        collection,
        id,
        draft: true,
        locale: (locale ?? claims.locale ?? undefined) as never,
        fallbackLocale: false,
        overrideAccess: true,
        depth: 1,
        populate: {
          sites: {
            name: true,
            slug: true,
            domain: true,
            locales: true,
            defaultLocale: true,
          },
        },
      });
    } catch {
      return notFound();
    }

    const record = doc as { site?: unknown };
    if (String(extractID(record.site)) !== String(site.id)) return notFound();

    return Response.json(stripRestrictedSiteFields(doc), {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  },
};
