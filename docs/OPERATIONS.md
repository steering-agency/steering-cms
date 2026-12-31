# Operations guide

For whoever installs and looks after a steering-cms instance. Commands use the standalone `docker-compose.yml`. For a tenant under nav-os, use the services in [`deploy/nav-os/cms.yml.example`](../deploy/nav-os/cms.yml.example): `cms-<tenant>-ops` there is `cms-ops` here.

- [What runs](#what-runs)
- [What to keep outside the server](#what-to-keep-outside-the-server)
- [Install](#install)
- [Media storage](#media-storage)
- [Backups](#backups)
- [Restore](#restore)
- [Upgrade and roll back](#upgrade-and-roll-back)
- [Background jobs](#background-jobs)
- [Replacing secrets](#replacing-secrets)
- [Before upgrading Payload](#before-upgrading-payload)

## What runs

| Service       | Image       | Job                                                              |
| ------------- | ----------- | ---------------------------------------------------------------- |
| `postgres`    | Postgres 16 | The database                                                     |
| `cms-migrate` | migrate     | Applies migrations, then exits                                   |
| `cms`         | runtime     | The admin, the API and webhook delivery                          |
| `cms-ops`     | migrate     | Backup, restore and other operator commands, only when asked for |

`cms-ops` starts only when named, for example `docker compose run --rm cms-ops pnpm ops:backup`.

## What to keep outside the server

Keep each in two places that are not the CMS server, and record who holds them.

| Secret                                   | Keep its exact value?   | If it is lost                                         |
| ---------------------------------------- | ----------------------- | ----------------------------------------------------- |
| Backup private key                       | Yes                     | **No backup can be read**                             |
| `PAYLOAD_SECRET`                         | Yes                     | A restore is refused. API tokens would need reissuing |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`     | No, make a new one      | Open admin tabs need a reload                         |
| Database and storage passwords           | No, make new ones       | Set them again                                        |
| Webhook and preview secrets of the sites | No separate copy needed | They are in the database backup                       |

## Install

1. Copy `.env.example` to `.env` and replace every placeholder. For production set `NODE_ENV=production`, an `https://` `CMS_PUBLIC_URL`, a random `PAYLOAD_SECRET` (`openssl rand -hex 32`), your own `POSTGRES_PASSWORD` and `CMS_INSTANCE_ID`, and:

   ```sh
   NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=$(openssl rand -base64 32)
   ```

   A production server does not start without this key. Without one, every installation of an image would share the key built into it.

2. Build and start:

   ```sh
   docker compose up -d --build
   ```

3. Create the first administrator. Nobody can sign up over the web in production.

   ```sh
   docker compose run --rm cms-migrate pnpm ops:admin bootstrap admin@example.com
   ```

4. Check `/api/readyz` answers 200, log in at `/admin`, and set up [backups](#backups) before anyone starts editing.

Put the server behind a TLS proxy that sets `X-Forwarded-For` and HSTS. The Compose file publishes port 3000 on `127.0.0.1` only.

## Media storage

Without `MEDIA_STORAGE_BUCKET`, uploads are kept in the `media_data` volume. With a bucket, on any S3-compatible service, use a different key for each purpose:

| Key         | Given to                  | Permissions on the one bucket                               |
| ----------- | ------------------------- | ----------------------------------------------------------- |
| Application | `cms`, `cms-migrate`      | List, read, write, delete, finish or abort multipart upload |
| Backup      | `cms-ops`                 | List and read                                               |
| Restore     | A restore, when it is run | List, read and write. No delete. Only the new, empty target |

No key that can create buckets or manage users belongs in any of these services. The MinIO policies for the three roles are in [`docker/minio/`](../docker/minio/), and `docker/minio/init.sh` creates the identities. `docker-compose.s3.yml` runs a MinIO server for development and tests only.

A provider of your choice needs: the S3 API with `ListObjectsV2`, `HeadObject`, `GetObject`, `PutObject`, `DeleteObject` and multipart upload, keys limited to one bucket, and storage and backups you trust. Test a backup and a restore against it before relying on it.

Switching between disk and bucket does not move existing files, and a backup restores only into the same kind of storage.

## Backups

A backup set holds the database and every media file it names, both taken from one moment. Editing can go on while it is made. It contains password hashes and site secrets.

Sets have format 2. A restore refuses any other format before writing anything, and there is no option to override that.

### Set up

1. On another machine, make a key pair. It prints the public key.

   ```sh
   age-keygen -o backup.key
   ```

   Store `backup.key` as described above. It never goes on the CMS server. The image reads classic and post-quantum `age` keys.

2. In `.env`, set the public key, and a host folder that is stored off this server (a mounted share or synchronised folder), writable by user 1000:

   ```sh
   BACKUP_AGE_RECIPIENT=age1...
   BACKUP_OFFSITE_PATH=/srv/cms-backups-offsite
   ```

   With the public key, sets are encrypted and the plain copy is removed. With the folder too, the encrypted set is copied there and read back. Without a public key, a set stays a plain folder and must not leave the server.

   Beside each encrypted set, `<set>.tar.age.json` holds, in plain text, only its name, time, label (`scheduled` or `upgrade`), size and checksum. Keep the two files together, under their own names. The name contains `CMS_INSTANCE_ID` and can be read by anyone who sees the folder, so do not put a customer's name or other sensitive information in that setting.

3. Run it every 12 hours, and check it from your monitoring. For example, in cron:

   ```
   15 */12 * * *  cd /opt/steering-cms && docker compose run --rm -T cms-ops pnpm ops:backup && docker compose run --rm -T cms-ops pnpm ops:backup prune
   45 * * * *     cd /opt/steering-cms && docker compose run --rm -T cms-ops pnpm ops:backup status
   ```

   Alert when either command fails.

### Commands

| Command                    | Does                                                                        |
| -------------------------- | --------------------------------------------------------------------------- |
| `pnpm ops:backup`          | Makes a set                                                                 |
| `pnpm ops:backup upgrade`  | Makes a set marked as taken before an upgrade                               |
| `pnpm ops:backup upgraded` | Records that the upgrade succeeded                                          |
| `pnpm ops:backup status`   | Fails unless the newest verified off-host set is at most 13 hours old       |
| `pnpm ops:backup prune`    | Deletes the sets that are no longer kept, in the local and off-host folders |

`prune` keeps the newest verified set of each of the last 14 days that have one, every set of the last 48 hours, and each upgrade's set until a later upgrade is confirmed. It deletes nothing when the last backup did not succeed, never deletes the newest verified set, and never deletes a set that does not verify: it reports it for you to look at.

When a file is missing, has another size than recorded, or is changed, replaced or deleted while the backup runs, the backup tries once more with a new snapshot. If that fails too, it gives up and leaves no set. A file that is there but cannot be read fails the backup at once.

### What a set proves

`age` shows that an encrypted set is undamaged, not who made it: anyone with the public key can make one. Each set therefore also holds `manifest.hmac`, made with `PAYLOAD_SECRET` over `manifest.json`, which in turn names the database dump and every media file. A restore checks it before writing anything, so it refuses a set that was changed or put together from others. The limits:

- It shows that someone holding `PAYLOAD_SECRET` made the set. It does not protect against someone who has taken over the CMS server.
- An old genuine set stays valid. A restore prints the name and time of its set: check them before you use the result.
- `status` and `prune` decrypt nothing. They go by the record beside each set, which is not authenticated, so whoever can write to the off-host folder can mislead them. Protect that folder, and prefer storage that keeps deleted versions.

### How much can be lost

With a set every 12 hours, the worst normal loss is 12 hours plus the time to make and copy one. The design targets are at most 24 hours of lost work and a restore within 4 hours. Recovery drills in a disposable environment, with about 60 MB of media, took well under a minute from empty hosts to a logged-in editor, not counting fetching images or backups. **Neither target has been verified on production hardware.** Run a drill on your own server, with your own amount of data, before you rely on them.

## Restore

A restore fills an **empty** database and **empty** media storage, checks what it wrote, and leaves outbound delivery on hold. Use new volumes, a new bucket or a new server. Keep the old data until you have checked the result.

You need: the set, the backup private key, the same `PAYLOAD_SECRET`, the same kind of media storage, and this version of the CMS or a newer one. The container needs free space of about twice the size of the set.

1. Prepare the new installation: a complete `.env` with the same `PAYLOAD_SECRET` and `CMS_INSTANCE_ID`, and the new storage. **Do not run `docker compose up` yet**: migrating or starting the CMS would leave the database no longer empty.

2. Make the key readable by user 1000 for the duration, and restore. The command starts Postgres only.

   ```sh
   docker compose run --rm -v /secure/backup.key:/run/age.key:ro cms-ops \
     pnpm ops:restore /app/offsite/<set>.tar.age identity=/run/age.key
   ```

   With bucket storage, give the restore key of the new bucket for this one command:

   ```sh
   export MEDIA_STORAGE_ACCESS_KEY_ID=... MEDIA_STORAGE_SECRET_ACCESS_KEY=...
   docker compose run --rm -v /secure/backup.key:/run/age.key:ro \
     -e MEDIA_STORAGE_ACCESS_KEY_ID -e MEDIA_STORAGE_SECRET_ACCESS_KEY cms-ops \
     pnpm ops:restore /app/offsite/<set>.tar.age identity=/run/age.key
   ```

3. Start the CMS. `cms-migrate` applies any newer migrations first.

   ```sh
   docker compose up -d
   ```

4. Log in, open some pages and media, and check `/api/readyz`.

5. Review users and API tokens that were disabled after the set was taken: the restore brought them back.

6. Release the hold, see below. Remove the private key from the server, and `unset` the restore key.

The restore refuses, before writing anything, a damaged, mixed or changed set, a set of another format, a renamed set or one whose record does not match it, a different `PAYLOAD_SECRET`, a set from a newer version or another kind of storage, a database that holds anything, other connections to the database, and media storage holding anything that is not part of the set. Media is written first and read back; the database is loaded last, in one transaction. If a restore is interrupted, run it again.

Never give a restored copy the storage keys of the original: deleting media in the copy would delete the real files.

### The restore hold

A restored database holds jobs that may already have been delivered, and website addresses that may no longer be right. Until a person releases it, no job runs, neither automatically nor from the admin, nothing is returned or deleted, and the delivery task refuses to send. Editing works, and new edits queue jobs.

```sh
docker compose run --rm cms-ops pnpm ops:jobs release
```

prints how many jobs are held and which website addresses they go to, without changing anything. Then choose:

- `release send` delivers the waiting jobs, including those that were running when the set was taken.
- `release discard` cancels the unfinished jobs that came with the set. It deletes nothing. Jobs queued by edits made during the hold are still sent.

Both ask for the installation's `CMS_INSTANCE_ID`. Finished, failed and cancelled jobs are never run again.

Do not add the hold by hand to a database that is already restored and in use: the statement notes which jobs came with the backup, and running it again would count later jobs among them.

## Upgrade and roll back

1. Read `CHANGELOG.md`, and pull or build the new images.
2. Stop the CMS: `docker compose stop cms`. Published websites keep serving.
3. Back up with the **new** `cms-ops` image: `docker compose run --rm cms-ops pnpm ops:backup upgrade`. It can back up the database of an earlier version.
4. Check: `docker compose run --rm cms-migrate pnpm ops:preflight`. It changes nothing. Settle the slugs it lists, with their redirects, as in [Legacy slugs](../README.md#legacy-slugs). It also lists headings of levels the editor no longer offers; saving keeps them, and they can be corrected before or after. To do that in the old version's admin, start the old image again, then start over at step 2.
5. Migrate and start: `docker compose up -d`.
6. Check `/api/readyz`, log in, try an edit, then let editors back.
7. `docker compose run --rm cms-ops pnpm ops:backup upgraded`.

| Problem                             | Response                                                           |
| ----------------------------------- | ------------------------------------------------------------------ |
| Preflight refuses                   | Nothing changed. Start the old image, fix what it lists, retry     |
| A migration fails                   | It was rolled back. Fix and run it again, or start the old image   |
| A fault shows after editing resumed | Run the previous image on the new schema. **Never `migrate:down`** |
| Data is damaged                     | Stop editing, save what is new, decide, then restore               |

Limits of earlier images on a newer schema:

- Before unique slugs: two drafts can take one slug, and Duplicate keeps the slug. Run `pnpm ops:preflight` after upgrading again.
- Before the restore hold and the bootstrap command: they do not know the hold, and create the first account from a web form. Never start one against a restored or an empty database that others can reach.

Migrations take a lock, run one at a time and need a direct connection to Postgres. Details are in the README.

### Rolling back the content model

Take and test-restore a backup immediately before upgrading. If preflight lists incompatible navigation, correct those records and retry the upgrade. The migration repeats the check under a database lock before changing the schema or data.

1. Pause editing. Before starting the previous image, deactivate every site with a website and revoke the remaining website tokens. Confirm that token reads are refused. Published websites can keep serving their stored content.
2. Drain or discard queued deliveries before starting the previous image.
3. Keep editing and token access paused while the previous image is running. Re-upgrade before resuming either. If anyone edited a document on the previous image, have an editor review, save and publish it again after re-upgrading.
4. Leave the upgraded schema in place. The alternative is to restore the verified pre-upgrade backup using the restore procedure, which sets a fresh restore marker and omits edits made after that backup.

## Background jobs

Each webhook is a job in the database. A server with `CMS_JOBS_AUTORUN=true` delivers waiting jobs and does the hourly upkeep. With several replicas, set it on exactly one. Give every service the same job settings; the Compose files do.

| Command                                 | Does                                          |
| --------------------------------------- | --------------------------------------------- |
| `pnpm ops:jobs`                         | Counts jobs. Changes nothing                  |
| `pnpm ops:jobs prune`                   | Deletes finished jobs past their keeping time |
| `pnpm ops:jobs release-stuck`           | Returns interrupted jobs, or fails them       |
| `pnpm ops:jobs release [send\|discard]` | Shows and ends a restore hold                 |

An interrupted job is returned after the recovery limit of 15 minutes. As upkeep runs hourly, that can take up to the limit plus an hour.

**Do not use `payload jobs:run`.** It skips the checks above: each attempt made during a hold uses up a retry, and a job of an inactive site is marked done without being sent.

## Replacing secrets

Replacing `PAYLOAD_SECRET`, for example after it leaked, is a separate procedure from a restore. Never do both in one step.

- Set the new value and restart. Passwords keep working, and everyone logs in again.
- Every API token stops working. Create new ones and give them to the frontends.
- Earlier backups still need the earlier value to restore. Keep it as long as you keep them.

Site webhook and preview secrets are replaced per site in the admin: clear the field and save.

## Images

Production images carry their version and commit as labels, and `ops:backup` records them in each set. Pin images by digest.

Next.js builds keys for its own preview mode into every image. This CMS does not use that mode; its preview links are signed with each site's own secret.

`scripts/verify-release.sh` builds the images and checks installation, backup and restore, upgrade and the guards against unsafe settings. It publishes nothing.

## Existing data

Before deploying over existing data, take the slug inventory described in [Legacy slugs](../README.md#legacy-slugs), and inspect stored redirect targets, navigation, footer and social links and page and post bodies against the rules in the README. A value they reject blocks the next save of its document.

## Before upgrading Payload

The job handling, the restore hold and the backup read Payload's database directly. Check these against the new version, and run the whole test suite and a restore drill:

- `payload_jobs` columns `input`, `processing`, `updated_at`, `total_tried`, `has_error`, `error`, `wait_until`, `completed_at`, and `payload_jobs_log` with `_parent_id` and `state`
- each ended attempt adds one log row and one to `total_tried`; delivery retries are counted from the log rows
- a job is claimed only while `processing` is false, and jobs of a batch run in parallel
- `payload.db.pool`, `payload.kv` and its `payload_kv` table, and the jobs `access.run` and `shouldAutoRun` settings
- how the storage adapter builds object keys (`prefix`, `_objectkey`, file name) and the `sizes_*_filename` and `sizes_*_filesize` columns of `media`

Recheck known advisories of dependencies too, especially before adding features that process HTML, edit code, render templates or run a development server.
