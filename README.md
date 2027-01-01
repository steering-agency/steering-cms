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

Docker builds use a pinned Node image.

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

6. Open `/admin`. In development, the user created there becomes super-admin. Production refuses that form; see [First administrator](#first-administrator).
7. Create a site, then create an API token bound to that site. Copy `apiKey` from the create response. Later reads omit it.

To install and look after a production instance, with backups and restores, follow the [operations guide](docs/OPERATIONS.md).

## First administrator

In production nobody can sign up as the first user over the web. Create that user from the server:

```sh
pnpm ops:admin bootstrap admin@example.com
```

With Compose: `docker compose run --rm cms-migrate pnpm ops:admin bootstrap admin@example.com`.

The command asks for the password twice without showing it. Without a terminal it reads the first line of standard input, for example from a secret manager; with Compose add `-T`. The password needs at least 14 characters. It is never a command argument or an environment variable, and it is never printed. Run `pnpm migrate` first.

`bootstrap` creates a super-admin only when there are no users. Running it again for that account changes nothing.

To get back into a locked or forgotten super-admin account:

```sh
pnpm ops:admin recover admin@example.com
```

| State                                             | `recover` result                                                      |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| The email is a super-admin                        | New password, lockout cleared, account active, earlier sessions ended |
| The email is unknown and no super-admin is active | Creates a super-admin                                                 |
| Anything else                                     | Refused. It never promotes an editor or site administrator            |

## Environment

| Name                           | Rule                                                                        |
| ------------------------------ | --------------------------------------------------------------------------- |
| `NODE_ENV`                     | `development`, `test`, or `production`. Default `development`.              |
| `PAYLOAD_SECRET`               | Required. At least 32 characters.                                           |
| `DATABASE_URI`                 | Required `postgres://` URL.                                                 |
| `CMS_PUBLIC_URL`               | Required admin and API origin. `https://` in production, except localhost.  |
| `CMS_INSTANCE_ID`              | Required slug, for example `diplomat`.                                      |
| `CMS_EXTENSIONS`               | Comma-separated registry keys. Default empty.                               |
| `CMS_CORS_ORIGINS`             | Comma-separated origins. Default empty.                                     |
| `CMS_JOBS_AUTORUN`             | Boolean. Default `true`. Runs webhook jobs and the hourly job upkeep.       |
| `CMS_JOBS_KEEP_SUCCEEDED_DAYS` | Days a succeeded job is kept. Default `30`, at least 1.                     |
| `CMS_JOBS_KEEP_FAILED_DAYS`    | Days a failed or cancelled job is kept. Default `90`, at least 1.           |
| `MEDIA_STORAGE_*`              | When `MEDIA_STORAGE_BUCKET` is set, the access key and secret are required. |
| `CMS_DEFAULT_LOCALE`           | Default content language, `fa` or `en`. Default `fa`.                       |
| `MEDIA_PUBLIC_BASE_URL`        | Optional public media origin, no trailing slash.                            |
| `PREVIEW_TOKEN_TTL_SECONDS`    | Default `600`.                                                              |
| `WEBHOOK_TIMEOUT_MS`           | Default `5000`, at most `120000`. A larger value is refused.                |
| `MEDIA_MAX_FILE_BYTES`         | Upload cap. Default `52428800` (50 MiB). Larger uploads get HTTP 413.       |
| `RATE_LIMIT_*_PER_MINUTE`      | `AUTH` 10, `PREVIEW` 120, `TOKEN` 600. `0` disables.                        |
| `BACKUP_DIR`                   | Where `ops:backup` writes. Default `backups`.                               |
| `BACKUP_AGE_RECIPIENT`         | An `age` public key. Sets are then encrypted.                               |
| `BACKUP_COPY_DIR`              | Off-host folder for encrypted sets. Needs the public key.                   |

A production server also needs `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, a base64 AES key of its own (`openssl rand -base64 32`), and does not start without it.

Compose also reads `POSTGRES_PASSWORD`, `CMS_TAG`, `BACKUP_OFFSITE_PATH` and `MEDIA_BACKUP_ACCESS_KEY_ID` with its secret.

Frontend processes use `CMS_API_URL`, `CMS_SITE_ID` (the site slug), `CMS_API_TOKEN`, `CMS_REVALIDATE_SECRET`, and `CMS_PREVIEW_SECRET`.

## Migrations

1. Change the schema.
2. Run `pnpm migrate:create <name>`.
3. Review the generated files.
4. Commit the migration. The owner does this.
5. Deploy runs the `cms-migrate` service.

Never enable schema `push` in production. This repo sets `push: false`.

### Running migrations

`pnpm migrate`, which the `cms-migrate` image runs, is the only supported way to migrate. It takes a lock in the database, so when several runners start together one migrates and the others wait, then find nothing to do.

`pnpm ops:preflight` runs the same checks and changes nothing. Both also list [stored slugs](#legacy-slugs) that need a decision, and [page and post bodies with other heading levels](#editorial-links). With Compose: `docker compose run --rm cms-migrate pnpm ops:preflight`.

Both stop without changing anything when:

- the server is older than Postgres 16
- the database was changed by development mode (schema push)
- the migration history has diverged from this version
- the database holds duplicate slugs or redirects that a pending migration must make unique
- existing navigation cannot meet the pending content-model migration's publication rules

The database must already exist. A wrong name in `DATABASE_URI` is an error, not a new empty database.

The lock belongs to one database session, so connect the runner to Postgres directly, not through a pooler in transaction mode. A runner waits 300 seconds for the lock; change this with `pnpm migrate lock-timeout=<seconds>`. The timeout message names the session that holds the lock. End it with `SELECT pg_terminate_backend(<pid>)` only when that runner no longer exists. A runner that loses its lock connection stops, its open migration is rolled back, and it is safe to run again.

Do not use `payload migrate`, `migrate:down`, `migrate:refresh`, `migrate:reset` or `migrate:fresh` against data you care about. They take no lock and run no checks, and all but the first undo migrations, which removes data.

### Rolling back

Leave the schema as it is. Follow the [content-model rollback procedure](docs/OPERATIONS.md#rolling-back-the-content-model) before starting a previous image across that migration. Never run `migrate:down` in production.

### Upgrading to unique slugs and redirects

Back up the database first. Run `pnpm ops:preflight`; it lists every duplicate with the document IDs. Resolve them in the admin, then migrate. The migration never renames or deletes a document. It locks the content tables while it runs and gives up after 30 seconds if it cannot get the locks, so run it at a quiet time.

If you roll back to the version before this one, it keeps working on the new schema, with two limits: it does not stop two drafts from taking one slug, and its Duplicate action keeps the slug. In both versions, different languages may use the same slug, and two documents of a site cannot both be live with one slug in one language. The previous version checks only the language being edited, so for a clash in the other language its message is only `slug_key, _locale: Value must be unique`. Run `pnpm ops:preflight` after upgrading again and resolve what it reports.

Direct SQL that changes publish status or a site bypasses the triggers that track live URLs. The preflight reports this and prints the statement that repairs it, for example `UPDATE pages_localized SET slug = slug;`.

## Health and readiness

| Path           | Answers                                                                     | Use for                           |
| -------------- | --------------------------------------------------------------------------- | --------------------------------- |
| `/api/healthz` | 200 while the process is up. It does not look at the database.              | Restarting a stuck process        |
| `/api/readyz`  | 200 `{"ok":true}`, or 503 with `"reason":"database"` or `"reason":"schema"` | Sending traffic, deployment gates |

`database` means Postgres did not answer within 2 seconds. `schema` means a migration that this version carries is not applied. Migrations newer than this version are fine, so a rolled-back image stays ready. The result is reused for 3 seconds. The container health check uses `/api/healthz`, so a database outage does not restart the CMS. It reconnects by itself.

## Background jobs

Each webhook is a job in the database. A server with `CMS_JOBS_AUTORUN=true` delivers waiting jobs, and when it starts and then every hour it:

- returns an interrupted job to waiting. A job counts as interrupted when it has been marked running for longer than the recovery limit of 15 minutes. It is delivered again with the same `X-Steering-Event-Id`.
- deletes succeeded jobs after 30 days, and failed or cancelled jobs after 90.

Waiting, scheduled, retrying and running jobs are never deleted.

A job is returned at most 5 times. Interrupted again, it is marked failed, logged as an error with its job and event ID, kept like any failed job and counted by `pnpm ops:jobs`. Publishing the document again queues a new delivery. Interruptions do not use up delivery retries. A job whose delivery is already recorded as succeeded is always returned, and finishes without being sent again.

Several jobs returned together become due 15 seconds apart. That makes it less likely, but not impossible, that a job which stops the server takes others with it, so a healthy job can also reach the limit.

| Command                       | Does                                          |
| ----------------------------- | --------------------------------------------- |
| `pnpm ops:jobs`               | Counts jobs. Changes nothing                  |
| `pnpm ops:jobs prune`         | Deletes finished jobs past their keeping time |
| `pnpm ops:jobs release-stuck` | Returns interrupted jobs, or fails them       |
| `pnpm ops:jobs release`       | Shows and ends a restore hold, see below      |

With Compose: `docker compose run --rm cms-migrate pnpm ops:jobs`.

## Backup and restore

`pnpm ops:backup` writes the database and the media it names as one verified set, and `pnpm ops:restore` puts it into empty storage. A restored database stays silent, sending no webhooks, until `pnpm ops:jobs release`. See the [operations guide](docs/OPERATIONS.md#backups).

## Unique slugs and redirects

A page, post or project has one slug, the same in every language. It is made from the title in the default language when that title has Latin letters; otherwise it must be typed. It has at most 100 characters and is changed in the default language; it is read-only in the other one. A document first written in the other language takes its slug from that title until the default language sets one.

A slug is unique within one site and one collection. It is taken while another document has it live or in its latest version, so a published page with an unpublished rename holds both slugs. The same slug is allowed on another site or in another collection.

Duplicating a document gives the copy a new slug such as `about-copy-7f3a`.

### Legacy slugs

Documents saved by an earlier version may hold a different slug in each language, a slug over 100 characters, or a slug that another document uses in the other language. No save changes a stored address by the way:

- A document with two addresses keeps both through ordinary saves. Changing one of them alone is refused, and so is publishing a draft that would move a published one. The message names the addresses.
- A published over-long or malformed slug stays until someone replaces it. A new one must be well formed, and so must one going live for the first time.
- A save that would give a document a slug another one holds is refused with `Slug already used (<language>)`.

**Take the inventory before upgrading over existing data.** Run the new version's `pnpm ops:preflight` against the database. It changes nothing and lists, with site and document ID, every document with more than one address, an over-long or malformed slug, or a slug that another document uses in another language.

Settle each entry:

1. Choose one slug. It must be free on that site and collection, in both languages.
2. Set it for every language. In the earlier version, type it in both languages in the admin and publish. After upgrading, send it in one write, since the admin edits one language at a time:

   ```
   PATCH /api/pages/<id>?locale=all
   {"slug": {"fa": "<slug>", "en": "<slug>"}, "_status": "published"}
   ```

   Publishing puts the latest version live, so publish or discard pending changes first. For a document that is not published, send `"_status": "draft"` and add `&draft=true`.

3. Redirect every published address that changed. There are no automatic redirects: add one under Redirects from each old path, exactly as the website serves it, language prefix included, to the new path.
4. Run the preflight again until it lists nothing you have not decided to keep.

A redirect's `from` path is unique within a site, whatever its locale setting.

Saves to one collection of one site, redirects included, run one after another. A save that waits more than 10 seconds gets HTTP 409 and can be retried.

A bulk edit saves the documents that do not conflict and lists the others. If the database itself fails it part way, for example because direct SQL took the same value at that moment, the whole edit is rolled back and gets HTTP 409.

A change is reported as saved only if the database kept it. Otherwise the request gets HTTP 409 with "The database could not complete this change": check the documents before trying again. A bulk delete that fails this way may already have deleted some of the documents.

## Tests

| Command         | Needs                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------- |
| `pnpm test`     | Nothing                                                                                  |
| `pnpm test:int` | A migrated, disposable database and a server started with `RATE_LIMIT_AUTH_PER_MINUTE=0` |
| `pnpm test:ops` | A disposable Postgres and S3 server and the tools below                                  |

The operations tests need `OPS_DATABASE_URI` pointing at a disposable Postgres 16 server; `psql`, `pg_dump` and `pg_restore` of 16; `age` and `age-keygen`; the `OPS_S3_*` settings printed by `scripts/test-storage.sh`, which starts a disposable MinIO server; and `OPS_SMALL_DISK`, a mounted file system of 1 MiB for the full-disk test. `.github/workflows/ci.yml` shows each step.

## Security limits

### Browser security

Production rejects a `CMS_PUBLIC_URL` that is an `http://` address other than localhost, any use of `PAYLOAD_DROP_DATABASE`, and a missing server action key. Migrations then exit with an error. The server process stays up, but every request fails and the health check does not pass. Login cookies are `HttpOnly` and `SameSite=Lax`, and also `Secure` when the URL is `https://`.

Responses carry `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN` and `Referrer-Policy: strict-origin-when-cross-origin`. A page on another origin cannot show CMS content, uploaded files included, in a frame. Set HSTS on the TLS proxy.

### Editorial links

Redirect targets, navigation and footer URLs, and social URLs accept:

- a path on the same site that starts with a single `/`, including non-Latin paths
- an absolute `http://`, `https://`, `mailto:` or `tel:` link

Navigation and footer URLs also accept a `#fragment` or a `?query` on the current page. Ordinary spaces around a value are removed before it is checked and saved.

Everything else is rejected, including relative paths such as `about`, `./x` and `../x`, protocol-relative `//host`, backslashes, control characters, embedded credentials and other schemes.

Links inside rich text follow the same rules as redirect targets, through every way of writing. A link to a document may point at a page, post or project.

Page and post bodies offer paragraphs, headings 2 and 3, bold, italic, links, ordered and unordered lists, block quotes and line breaks. Other blocks are refused. Other formatting, such as underline or alignment, is removed from what a save adds, but never from what is stored: a body that already holds a kind of formatting keeps it, in that language. Project bodies keep the wider editor.

A stored heading of level 1, 4, 5 or 6 keeps its level through edits in the admin and the API. A save cannot add one, or change one to another of these levels: splitting such a heading, or pasting one in, is refused with a message. To correct a heading, select it and choose Heading 2 or 3. A restored or duplicated version keeps its own headings, so an earlier version can bring one back, as a draft.

**Before deploying over existing data**, inspect the stored redirect targets, navigation, footer and social URLs, and rich text, and correct any value these rules reject. Such a value blocks the next save of the document that holds it, even when the edit is to another field. In page and post bodies this means unsafe links and other blocks, such as images, tables, rules or check lists; formatting and heading levels block nothing. Correct them in the earlier version's admin, before upgrading: the new admin cannot open a body that holds an image, table, rule or embedded record (correct those through the API).

The new version's `pnpm ops:preflight` lists every page and post with a heading of another level, in each language: published, latest version and earlier versions. It does not list the blocks or links above.

## Editorial safety

- Restoring a version always makes a draft. The live page changes only when the draft is published. A Local API caller must pass `draft: true`.
- The published version stays in the history even after 50 later versions.
- A whole document is published. `publishSpecificLocale` is refused. The admin may still offer "Publish in <language>"; it is refused too.
- A site with pages, posts, projects, media, redirects, settings, a menu, a footer or an API token cannot be deleted.
- The site of a record or an API token cannot be changed after it is created. To give a frontend access to another site, create a token for that site.

### Outbound URLs

`revalidateUrl` and `previewUrl` must use `https://` in production. Production also rejects loopback, RFC1918 and other private ranges, IPv6 ULA, `localhost` names, and link-local addresses including `169.254.169.254`. Link-local and cloud metadata addresses are rejected in every environment. Before each webhook the CMS resolves the hostname, gives up after 10 seconds, and rejects it if any address is blocked. Redirects are not followed.

This does not defend against a DNS server that changes its answer between the check and the request. Only a super-admin can set these URLs. A frontend reachable only on a private network cannot receive webhooks in production.

### Site secrets

Leave a secret empty to generate one. A manual value needs at least 32 characters, at least 10 different characters, and no whitespace. Stored values are checked only when they change.

### Rate limits

Limits apply per client IP and per minute:

- `AUTH`: `POST /api/users/{login,forgot-password,reset-password,unlock,first-register}`
- `PREVIEW`: `/api/preview-content/*`
- `TOKEN`: requests with an `api-tokens API-Key` header

A limited request gets HTTP 429 with `Retry-After`. Counters live in process memory: they reset on restart and are not shared between replicas.

The client IP is the last `X-Forwarded-For` entry, so run the CMS behind a reverse proxy that sets it, such as Traefik. Without one, a caller can forge the header. With a CDN in front of the proxy, clients can share a bucket.

## Media storage

Single-node production can keep uploads on local disk. Compose mounts the named volume `media_data` at `/app/media`. Without a volume, uploads are lost when the container is replaced. `ops:backup` includes it.

Use an S3-compatible service (set `MEDIA_STORAGE_BUCKET`) when running more than one replica or on a host without durable disk. Switching later does not move existing files. Objects land at `<instance>/<site>/<_objectKey>/<file>`. Without a public bucket or CDN route, Payload serves files at `/api/media/file/*`.

Use separate keys for the application, backups and restores; see the [operations guide](docs/OPERATIONS.md#media-storage).

For development and tests, `docker-compose.s3.yml` runs a local MinIO server:

```sh
cp .env.minio.example .env.minio   # root credentials for MinIO only
docker compose -f docker-compose.yml -f docker-compose.s3.yml up -d
```

Set the `MEDIA_STORAGE_*` values from `.env.example`.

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

Locales are `fa` (RTL) and `en`. `CMS_DEFAULT_LOCALE` chooses the default one. A field is never filled from the other language: an empty value is returned empty, also when a request names a `fallback-locale`. A request without `locale`, or with one the CMS does not have, is in the default language.

Frontends request public pages with `?locale=<l>`. A document whose `title` is empty in that locale is untranslated. The frontend returns 404 and omits that locale from hreflang and the sitemap.

Publishing with `locale=all` checks the required fields of every language.

Publish status is per document.

## Frontend connection contract

Authenticate REST calls with:

```
Authorization: api-tokens API-Key <key>
```

Example for an English-default site:

```
GET /api/pages?where[slug][equals]=about&locale=en&depth=1
```

Unapproved Persian text is returned as `null` on `locale=fa` reads and in the `fa` entries on `locale=all` reads. Eligible English text remains available in `locale=en` and in the `en` entries on `locale=all`. The CMS retains the stored Persian text and version history.

An unchanged English publication from before the content-model upgrade remains readable when its earlier published version can be verified and only newly introduced field requirements are unmet. Complete the current requirements before publishing a new revision.

### Query limits

Requests made with an API token are capped. Admin users are not affected.

| Request                                  | Result                             |
| ---------------------------------------- | ---------------------------------- |
| No `limit`                               | 10 items                           |
| `limit` above 100, `limit=0` or negative | 100 items                          |
| `pagination=false` without a `limit`     | 10 items, with pagination still on |
| `depth` above 2                          | Depth 2                            |

No request returns more than 100 items. To read a whole collection, request pages with `limit=100&page=<n>`, starting at 1, until `hasNextPage` is `false`.

### Preview

1. The frontend `/api/preview?token=` verifies the token with `CMS_PREVIEW_SECRET`, enables draft mode, stores the token in an httpOnly Secure SameSite=Lax cookie, and redirects to its own route.
2. In draft mode, pages fetch `GET {CMS_API_URL}/api/preview-content/{collection}/{id}?locale=..` with header `X-Preview-Token` and `cache: 'no-store'`.
3. When the token expires, the editor clicks Preview again.

Preview responses send `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`.

### Preview token

The admin Preview button opens `{previewUrl}/api/preview?token=<token>`.

```
token   = payloadPart "." signaturePart
payload = base64url(JSON claims)                               (no padding)
sig     = base64url(HMAC_SHA256(previewSecret, payloadPart))   (no padding)
```

The HMAC input is the encoded `payloadPart` string, not the JSON. The key is the secret string as UTF-8; do not decode it first.

| Claim        | Type                   | Meaning                         |
| ------------ | ---------------------- | ------------------------------- |
| `v`          | `1`                    | Format version                  |
| `site`       | string                 | Site slug                       |
| `collection` | string                 | `pages`, `posts`, or `projects` |
| `id`         | number or string       | Document id                     |
| `slug`       | string or `null`       | Slug when the token was made    |
| `locale`     | `"fa"`, `"en"`, `null` | Editing locale                  |
| `exp`        | number                 | Expiry, unix seconds            |

The frontend accepts a token only when all of these hold:

1. It has exactly two dot-separated parts.
2. The signature matches, compared with `timingSafeEqual` after a length check.
3. `v === 1` and `exp > now`.
4. `site` equals `CMS_SITE_ID`.

Build the redirect from `collection`, `slug`, and `locale` with your own route map. Never redirect to a URL taken from the request.

On `preview-content`, a `?locale=` value must equal the `locale` claim. When the claim is `null`, omit the parameter, otherwise the CMS returns 401. The response is the document itself (depth 1, no locale fallback). Failures return 401 or 404.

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

`previousSlug` is present only in the case described below.

Headers:

- `X-Steering-Timestamp`: unix seconds
- `X-Steering-Signature`: `sha256=<hex>`
- `X-Steering-Event-Id`: unique id

Verify in a Next.js route handler:

1. Read the raw body with `await req.text()`.
2. Reject when `|now - ts| > 300` seconds.
3. Recompute HMAC-SHA256 over `${ts}.${raw}` with `CMS_REVALIDATE_SECRET`.
4. Compare with `timingSafeEqual` after a length check.
5. De-duplicate on `X-Steering-Event-Id`. Retries reuse the id.
6. Revalidate the tags below and return 200.

Tag every CMS fetch with `cms:<site>:<collection>`, and single-document fetches also with `cms:<site>:<collection>:<slug>`. On a webhook, expire the collection tag, plus the `slug` and `previousSlug` tags when present. In Next.js 16 use `revalidateTag(tag, { expire: 0 })`.

#### Events

| `event`     | Sent when                                                              | `slug`       |
| ----------- | ---------------------------------------------------------------------- | ------------ |
| `publish`   | A page, post, or project is saved as published, including every resave | Current slug |
| `unpublish` | A published page, post, or project returns to draft                    | Current slug |
| `delete`    | Any tracked document is deleted, even a never-published draft          | Last slug    |
| `update`    | Redirects, site settings, navigation, or footer are created or saved   | `null`       |

- Saving a draft over a published document sends nothing. So does saving a never-published draft.
- `locale` is the locale of the editing request, or `null`. Publish status is per document, so revalidate every locale.
- Media and site record changes send nothing.
- Delivery expects a 2xx response. Failures are retried with exponential backoff. Order is not guaranteed.
- A failed delivery never undoes the change. The delivery job is stored in the same transaction as the change, so if the database cannot store the job, the change is not saved either.

#### `previousSlug`

On `publish`, `previousSlug` is sent when the slug that was published before this save differs from the new one, including after draft saves. It is compared in the request locale only.

**Known limitations:** a slug changed in another locale is not reported. An `unpublish` after a draft slug change does not carry the old published slug. Expire the collection tag on every event so old URLs do not stay cached.

Keep a time-based ISR fallback, for example 3600 seconds. Do not fetch the CMS at request time for public pages. A failed regeneration keeps serving the stale page.

## Security

Report vulnerabilities privately; see [SECURITY.md](SECURITY.md).

## Delivery

See [docs/DELIVERY-MODEL.md](docs/DELIVERY-MODEL.md) for the Steering-hosted track, the client handover track, the extension boundary, and the persistent-runtime requirement.
