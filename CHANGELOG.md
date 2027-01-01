# Changelog

No version has been released or published yet.

## Unreleased

### Before you upgrade

- A production server now needs `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`: `openssl rand -base64 32`.
- Production no longer creates the first user from the web. Use `pnpm ops:admin bootstrap <email>`.
- Migrations are run only with `pnpm migrate`. A migration makes slugs and redirects unique and stops, changing nothing, if duplicates exist. See `pnpm ops:preflight`.
- MinIO moved out of `docker-compose.yml` into `docker-compose.s3.yml`, for development and tests only, without default credentials.
- Storage settings without `MEDIA_STORAGE_BUCKET` are now refused instead of ignored.
- `WEBHOOK_TIMEOUT_MS` above 120000 is refused.
- Empty fields are no longer filled from the other language, and a `fallback-locale` parameter is ignored. A frontend that relied on this must handle empty values.
- Website tokens now receive Persian text only when Persian is selected for publication and the saved translation has a valid approval. Existing Persian text and history stay in the database. Eligible English results are preserved, including in `locale=all` responses.
- The content-model migration refuses existing navigation that cannot be published. Correct the records listed by `pnpm ops:preflight` and retry. Follow the [content-model rollback procedure](docs/OPERATIONS.md#rolling-back-the-content-model) before starting an earlier image.
- All languages of a page, post or project share one slug. **Before upgrading, run the new version's `pnpm ops:preflight`** and settle the slugs it lists, with redirects: see "Legacy slugs" in the README. A document whose languages differ keeps both addresses until one slug is set for every language.
- A slug is at most 100 characters. A published longer one stays until it is replaced.
- Restoring a version makes a draft and no longer publishes it. A Local API caller must pass `draft: true`.
- Publishing a single language is refused.
- A site that still has content cannot be deleted. The site of a record or an API token cannot be changed; create a new token for the other site.
- Rich text is held to the editorial link rules, and page and post bodies to a smaller set of blocks. Stored content that breaks them blocks the next save of its document.
- The page and post editor offers headings of level 2 and 3 only. A stored heading of another level keeps it, but no save adds one; a pasted level 1 heading is refused until it is changed. `pnpm ops:preflight` lists the pages and posts that hold one.
- The page and post editor no longer offers underline, alignment and other formatting beyond bold and italic, and a save does not add them. Formatting already stored is kept.

### Added

- Backup and restore of database and media together: `ops:backup` and `ops:restore`, with encryption, an off-host copy, an age check and retention.
- A restore hold that keeps a restored database from sending anything until it is released.
- `/api/readyz`, administrator bootstrap and recovery, job retention and recovery of interrupted jobs.
- A release verification script and a manually started workflow. Nothing is published.
- An operations guide and a security policy.
- `CMS_DEFAULT_LOCALE`, to make `en` or `fa` the default content language.

### Changed

- Separate storage keys for the application, backups and restores.
- Compose pins Postgres by digest; images carry version and commit labels.
- Stricter rules for editorial links, site secrets, outbound addresses and query limits.

### Fixed

- A save that the database did not keep is no longer reported as successful.
- The published version of a document is no longer pushed out of its history by later drafts.
- Lost database connections no longer stop the server.
