# Delivery model

steering-cms ships as one reusable MIT core. Each organization gets its own instance. Sites inside that instance share the schema and stay isolated by access control.

## Internal track (Steering-hosted)

Steering operates one `cms-<tenant>` service per client under nav-os Compose, behind Traefik.

- The database is `cms_<tenant>` on the shared nav-os Postgres.
- Secrets live in Infisical.
- Images are pinned by digest, the runtime and migrate image of one version together.
- A one-shot migrate service runs before the app starts.
- Backups run from the `ops` service, to storage off the host.

The copy-ready Compose template is `deploy/nav-os/cms.yml.example`. Applying it is a separate nav-os change.

## External client track (handover)

The client receives a dedicated instance from a tagged release and runs the standalone `docker-compose.yml`.

- Access is limited to that client's sites.
- Setup and dependency docs ship with the instance.
- Handover checklist:
  1. Rotate `PAYLOAD_SECRET`, site secrets, and API tokens.
  2. Remove Steering accounts.
  3. Set up backups with a key pair the client holds, and run a restore with them.
  4. Document the DNS and TLS ownership transfer.
- Ownership boundary: the client owns updates after handover. The MIT license keeps the Steering core reusable.

## Extension boundary

Only generic, reusable modules may enter `steering-cms` behind `CMS_EXTENSIONS`. The `projects` module is the example.

Client-specific or proprietary models, including Diplomat sales units, leads, and pricing, must never enter the shared schema or its migrations. Those models stay outside the core and belong to the client.

Acceptance test: the module has no client names or business rules, and it would make sense for a second client.

## Runtime requirement

Webhook delivery depends on `jobs.autoRun`. That runner needs a persistent, long-running container, either nav-os Compose or the handover Docker Compose.

Serverless or edge hosting, including Vercel functions, is not supported. Queued jobs would never run.

With more than one replica, set `CMS_JOBS_AUTORUN=true` on exactly one instance and `false` on the others.

## Versioning

Releases use semver tags `vX.Y.Z` matching the version in `package.json`, and `latest` is not used. No release has been published yet. Changes are recorded in [CHANGELOG.md](../CHANGELOG.md). Schema changes always ship with migrations.

Installing, upgrading, backing up and restoring are described in [OPERATIONS.md](OPERATIONS.md).
