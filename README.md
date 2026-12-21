# steering-cms

Reusable headless CMS core for Steering Agency. One Payload CMS 3 instance serves one organization and many sites. Independent Next.js frontends read published content over a site-scoped REST API and rebuild through HMAC-signed revalidation webhooks.

```
Editors ──► steering-cms (Payload + Postgres)
                 │
                 ├── REST (published, site token) ──► Next.js frontends
                 └── signed webhooks ───────────────► ISR revalidation
```

Public sites keep serving static pages when the CMS is down.

## Prerequisites

- Node.js ≥ 24.22.3
- pnpm 12.23.0
- Docker and Docker Compose
- gitleaks (lefthook pre-commit)

This machine currently runs Node 24.11.1. Local `pnpm dev` needs Node 24.22.3 or newer. Docker builds use a pinned Node image that already meets that floor.

## Quick start

1. Install dependencies.

```sh
pnpm i
```

2. Copy the environment file.

```sh
cp .env.example .env
```

3. Start Postgres.

```sh
pnpm db:up
```

4. Apply migrations.

```sh
pnpm migrate
```

5. Start the CMS.

```sh
pnpm dev
```

6. Open `/admin`. The first user becomes super-admin.
7. Create a site, then create an API token bound to that site. Copy `apiKey` from the create response. Later reads omit it.

## Environment

| Name                        | Rule                                                                        |
| --------------------------- | --------------------------------------------------------------------------- |
| `NODE_ENV`                  | `development`, `test`, or `production`. Default `development`.              |
| `PAYLOAD_SECRET`            | Required. At least 32 characters.                                           |
| `DATABASE_URI`              | Required `postgres://` URL.                                                 |
| `CMS_PUBLIC_URL`            | Required admin and API origin.                                              |
| `CMS_INSTANCE_ID`           | Required slug, for example `diplomat`.                                      |
| `CMS_EXTENSIONS`            | Comma-separated registry keys. Default empty.                               |
| `CMS_CORS_ORIGINS`          | Comma-separated origins. Default empty.                                     |
| `CMS_JOBS_AUTORUN`          | Boolean. Default `true`.                                                    |
| `MEDIA_STORAGE_*`           | When `MEDIA_STORAGE_BUCKET` is set, the access key and secret are required. |
| `MEDIA_PUBLIC_BASE_URL`     | Optional public media origin, no trailing slash.                            |
| `PREVIEW_TOKEN_TTL_SECONDS` | Default `600`.                                                              |
| `WEBHOOK_TIMEOUT_MS`        | Default `5000`.                                                             |

Compose also reads `POSTGRES_PASSWORD` and `CMS_TAG`.

Frontend processes use `CMS_API_URL`, `CMS_SITE_ID` (the site slug), `CMS_API_TOKEN`, `CMS_REVALIDATE_SECRET`, and `CMS_PREVIEW_SECRET`.

## Migrations

1. Change the schema.
2. Run `pnpm migrate:create <name>`.
3. Review the generated files.
4. Commit the migration. The owner does this.
5. Deploy runs the `cms-migrate` service.

Never enable schema `push` in production. This repo sets `push: false`.

## S3 and MinIO

Leave `MEDIA_STORAGE_BUCKET` unset to store files on local disk under `media/`.

To use the local MinIO profile:

```sh
docker compose --profile s3 up -d
```

Set the `MEDIA_STORAGE_*` values from `.env.example`. Objects land at `<instance>/<site>/<_objectKey>/<file>` in bucket `cms-media`.

On nav-os, MinIO is internal-only. Without a public bucket or CDN route, Payload serves files at `/api/media/file/*`.

## Extensions

`CMS_EXTENSIONS` switches modules on per instance. Every instance shares one schema and one image. Disabled modules stay in the schema, stay hidden in the admin, and deny API access.

Boundary rule: only generic, reusable modules belong here. Client names and client business rules do not. Diplomat sales units, leads, and pricing never enter this core.

## Roles

| Resource                          | super-admin          | site-admin                                | site-editor                              | API token                | Anonymous |
| --------------------------------- | -------------------- | ----------------------------------------- | ---------------------------------------- | ------------------------ | --------- |
| Sites, public fields              | CRUD                 | Read; update name, locales, defaultLocale | Read                                     | Read own site            | —         |
| Sites, restricted fields          | Read, create, update | —                                         | —                                        | —                        | —         |
| Users                             | CRUD                 | Manage site-editors on own sites          | Read and update self                     | —                        | —         |
| API tokens                        | CRUD                 | —                                         | —                                        | —                        | —         |
| Pages, posts, projects            | CRUD and publish     | CRUD and publish                          | Create, read, update, publish; no delete | Read published, own site | —         |
| Versions and drafts               | Read                 | Read                                      | Read                                     | —                        | —         |
| Media records                     | CRUD                 | CRUD                                      | Create, read, update; no delete          | Read own site            | 403       |
| Media files                       | Read                 | Read                                      | Read                                     | Read                     | Read      |
| Redirects                         | CRUD                 | CRUD                                      | Read                                     | Read own site            | —         |
| Site settings, navigation, footer | CRUD                 | Read and update                           | Read                                     | Read own site            | —         |
| Jobs                              | Read                 | —                                         | —                                        | —                        | —         |

Restricted site fields are `revalidateUrl`, `revalidateSecret`, `previewUrl`, and `previewSecret`. Only a super-admin can read or write them. They never appear in REST responses for other actors, including populated relationships.

## Localization

Locales are `fa` (default, RTL) and `en`. Empty English values fall back to Persian in the admin and in the default API.

Frontends request public pages with `?locale=<l>&fallback-locale=none`. A document whose `title` is empty in that locale is untranslated. The frontend returns 404 and omits that locale from hreflang and the sitemap.

Publish status is per document.

## Frontend connection contract

Authenticate REST calls with:

```
Authorization: api-tokens API-Key <key>
```

Example:

```
GET /api/pages?where[slug][equals]=about&locale=fa&fallback-locale=none&depth=1
```

### Preview

1. The frontend `/api/preview?token=` verifies the token with `CMS_PREVIEW_SECRET`, enables draft mode, stores the token in an httpOnly Secure SameSite=Lax cookie, and redirects to its own route.
2. In draft mode, pages fetch `GET {CMS_API_URL}/api/preview-content/{collection}/{id}?locale=..` with header `X-Preview-Token` and `cache: 'no-store'`.
3. When the token expires, the editor clicks Preview again.

Preview responses send `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`.

### Revalidation webhook

The CMS POSTs JSON:

```json
{
  "siteId": "diplomat",
  "collection": "pages",
  "slug": "about",
  "locale": "fa",
  "event": "publish"
}
```

Headers:

- `X-Steering-Timestamp`: unix seconds
- `X-Steering-Signature`: `sha256=<hex>`
- `X-Steering-Event-Id`: unique id

Verify in a Next.js route handler:

1. Read the raw body with `await req.text()`.
2. Reject when `|now - ts| > 300` seconds.
3. Recompute HMAC-SHA256 over `${ts}.${raw}` with `CMS_REVALIDATE_SECRET`.
4. Compare with `timingSafeEqual` after a length check.
5. De-duplicate on `X-Steering-Event-Id`.
6. Call `revalidateTag(\`cms:${siteId}:${collection}:${slug}\`)` and return 200.

Keep a time-based ISR fallback, for example 3600 seconds. Tag fetches `cms:<site>:<collection>:<slug>`. Do not fetch the CMS at request time for public pages. A failed regeneration keeps serving the stale page.

## Delivery

See [docs/DELIVERY-MODEL.md](docs/DELIVERY-MODEL.md) for the Steering-hosted track, the client handover track, the extension boundary, and the persistent-runtime requirement.
