# Phase 2: connecting a Next.js site

Status: proposal. No site repository has been inspected or changed.

One frontend deployment reads one site from one `steering-cms` instance. The full preview and webhook formats are in [README.md](../README.md#frontend-connection-contract).

## Frontend environment (server-side only)

| Name                    | Value                         |
| ----------------------- | ----------------------------- |
| `CMS_API_URL`           | CMS origin, no trailing slash |
| `CMS_SITE_ID`           | The site's `slug`             |
| `CMS_API_TOKEN`         | API key bound to that site    |
| `CMS_REVALIDATE_SECRET` | The site's `revalidateSecret` |
| `CMS_PREVIEW_SECRET`    | The site's `previewSecret`    |

None of these may use the `NEXT_PUBLIC_` prefix.

## CMS setup per site

1. Create the site: `slug`, `locales`, `defaultLocale`.
2. Set `previewUrl` (site origin) and `revalidateUrl` (for example `https://<site>/api/revalidate`). Production needs public `https://` hosts.
3. Copy the two generated secrets into the frontend environment.
4. Create an API token for the site and copy the key from the create response.

## Read API

Header: `Authorization: api-tokens API-Key <key>`. The token is read-only, sees only its own site, and never sees drafts.

| Content       | Request                                                                  |
| ------------- | ------------------------------------------------------------------------ |
| Page by slug  | `GET /api/pages?where[slug][equals]=<s>&locale=<l>&fallback-locale=none` |
| Post list     | `GET /api/posts?sort=-publishedAt&limit=<n>&page=<p>&locale=<l>`         |
| Projects      | `GET /api/projects` (only if `CMS_EXTENSIONS` includes `projects`)       |
| Settings      | `GET /api/site-settings?limit=1&locale=<l>`                              |
| Navigation    | `GET /api/navigation?limit=1&locale=<l>`                                 |
| Footer        | `GET /api/footer?limit=1&locale=<l>`                                     |
| Redirects     | `GET /api/redirects?limit=100&page=<p>`                                  |
| Media records | `GET /api/media`; file URLs need no token                                |
| Site          | `GET /api/sites`                                                         |

- List responses are `{ docs, totalDocs, totalPages, page, ... }`. Add `depth=1` to populate relations. A relation the token cannot read may come back as a bare id.
- A token request returns at most 100 items and populates to depth 2 at most. Page until `hasNextPage` is `false`. See [query limits](../README.md#query-limits).
- Treat a document with an empty `title` in a locale as untranslated: 404, and leave it out of hreflang and the sitemap.
- Media URLs point at the CMS origin, or at `MEDIA_PUBLIC_BASE_URL`. Add that host to `images.remotePatterns`.
- On HTTP 429, wait for `Retry-After`. A large static build from one IP can exceed `RATE_LIMIT_TOKEN_PER_MINUTE` (default 600).

## Frontend work

1. `lib/cms`: server-only fetch client with cache tags `cms:<site>:<collection>` and `cms:<site>:<collection>:<slug>`, plus time-based revalidation.
2. `app/api/revalidate/route.ts`: verify the signature over the raw body, de-duplicate, expire tags.
3. `app/api/preview/route.ts`: verify the token, enable draft mode, store the token in an httpOnly cookie, redirect by route map.
4. Draft rendering through `preview-content` with `X-Preview-Token` and `cache: 'no-store'`.
5. Redirects, sitemap, hreflang, and `seo` fields.
6. A lexical rich-text renderer for `content`.

## Suggested order

One site end to end on staging, then repeat. Exit checks: publish appears on the site; a slug change removes the old URL; preview shows a draft; a bad signature is rejected; the site still serves with the CMS stopped.

## Owner decisions before editing site repos

1. Which site goes first: `steering-website`, `irc-group-website`, or `diplomat-website`.
2. `diplomat-website`: what happens to its conflicting local `payload/` directory.
3. One CMS instance per organization (current delivery model), and therefore which `CMS_INSTANCE_ID` and host each site uses.
4. Per site: locales, default locale, URL scheme, and whether `projects` is needed.
5. Existing content: migrate into the CMS or start empty.
6. `previousSlug` bug for draft-rename-then-publish and revert: fixed in `src/hooks/enqueueRevalidation.ts` and covered by `tests/int/previousSlug.int.test.ts` (verified: 64/64 unit, 16/16 int). Two minor caveats remain — other-locale slug changes and unpublish after a draft slug rename — documented in `README.md` and covered by expiring the collection tag on every webhook.
7. Where builds run, and whether they can reach the CMS at build time.
