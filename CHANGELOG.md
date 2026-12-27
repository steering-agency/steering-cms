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

### Added

- Backup and restore of database and media together: `ops:backup` and `ops:restore`, with encryption, an off-host copy, an age check and retention.
- A restore hold that keeps a restored database from sending anything until it is released.
- `/api/readyz`, administrator bootstrap and recovery, job retention and recovery of interrupted jobs.
- A release verification script and a manually started workflow. Nothing is published.
- An operations guide and a security policy.

### Changed

- Separate storage keys for the application, backups and restores.
- Compose pins Postgres by digest; images carry version and commit labels.
- Stricter rules for editorial links, site secrets, outbound addresses and query limits.

### Fixed

- A save that the database did not keep is no longer reported as successful.
- Lost database connections no longer stop the server.
