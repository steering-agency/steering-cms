# Steering CMS — Initial Execution Prompt

You are bootstrapping the reusable headless CMS repository `steering-cms` under the `steering-agency` GitHub organization.

## Context
- GitHub repo: `steering-agency/steering-cms` (already created, Public, connected as `origin`).
- Existing repos (READ-ONLY reference only): `nav-os`, `nav-gateway`, `diplomat-website`, `irc-group-website`, `steering-website` (Next.js frontends).
- Architecture decision: ONE reusable CMS core (`steering-cms`) built on **Payload CMS v3 (TypeScript, MIT license)** with **PostgreSQL**.
  - **Single-tenant per organization** (dedicated instance per client/org by default) with **multi-site support** inside each instance (e.g., Diplomat tenant manages both `diplomat-website` and `diplomat-baran-website`).
  - Independent Next.js frontends connect via read-only site-scoped REST API + signed revalidation webhooks (Static/ISR), so public websites stay online even if the CMS is down.
  - CMS usage is optional per website (simple landing pages do not connect).

## Strict Safety & Execution Rules
1. **Plan first:** Inspect existing `steering-agency` repos strictly **read-only** (check Next.js conventions, env naming, and `nav-os` container/deployment conventions if accessible). Do NOT modify any existing repository.
2. Present a concise architecture & scaffolding plan (directory tree, collections, RBAC matrix, env vars, and deployment template) and **wait for explicit owner approval** before generating code files.
3. **No auto-commits or auto-pushes:** Leave changes in the working tree unless explicitly instructed; the owner writes their own git commit messages.
4. Keep scope strictly to the MVP bootstrap—no page builder, no billing, no plugin marketplace, no dynamic JSONB schema builder.

## Required Deliverables (Once Approved)
1. **License & Repo Hygiene**
   - Add an **MIT `LICENSE`** file at the repo root and a clean `.gitignore` and `.env.example`.
2. **Payload CMS v3 Core (TypeScript + PostgreSQL)**
   - Initialize Payload CMS v3 in TypeScript with PostgreSQL adapter (`@payloadcms/db-postgres`), strict TypeScript config, and clean environment-variable validation.
   - Include a minimal `Dockerfile` / `docker-compose.yml` template aligned with `nav-os` conventions (app + Postgres) without hardcoding secrets.
3. **Modular Schema-as-Code Structure (Single-Tenant, Multi-Site)**
   - Separate core collections from project-specific extensions:
     - `src/collections/core/`: `Sites` (name, slug, domain, locales, active flag, revalidation webhook URL & secret), `Users`, `Media`, `Pages`, `Posts`, `Redirects` (placeholder/minimal).
     - `src/collections/extensions/`: example modular extension `Projects` (showing how client-specific collections like Diplomat projects plug in cleanly without polluting core).
     - `src/globals/`: site-scoped `SiteSettings` / navigation / footer config.
     - Reusable `seo` field group (`metaTitle`, `metaDescription`, `ogImage`, `slug`, `canonicalUrl`, `noIndex`).
4. **Bilingual Localization**
   - Configure Payload localization for **Persian (`fa`, default/RTL)** and **English (`en`)** on all content and SEO fields, with clean fallback behavior.
5. **RBAC & API Access Control**
   - Email-based authentication in `Users`.
   - Roles:
     - `super-admin` (Steering team: full access across all sites in the instance).
     - `site-admin` and `site-editor` (client users: strictly scoped to their assigned `sites` via Payload access control functions on read/create/update/delete).
   - Site-scoped **read-only API tokens** restricted to `published` documents for that `site_id`, plus a separate authenticated Preview mechanism for drafts.
6. **Draft / Preview / Publish Workflow**
   - Enable Payload `versions` and `drafts` on `Pages`, `Posts`, and `Projects`, with a preview URL generator pointing to the target site's Next.js preview route.
7. **S3-Compatible Media Storage Placeholder**
   - Configure `@payloadcms/storage-s3` (env-driven endpoint, bucket, region, credentials, and tenant/site prefix) with local fallback for development.
   - Include `alt` (localized) and basic metadata fields on `Media`.
8. **Signed Revalidation Webhooks for Next.js**
   - Add an `afterChange` / `afterDelete` hook on publishable collections that sends an **HMAC-SHA256 signed POST webhook** (with timestamp header and minimal payload: `siteId`, `collection`, `slug`, `locale`, `event`) to the site's configured Next.js revalidation endpoint.
   - Handle webhook failures gracefully (non-blocking logging, never failing the CMS save transaction).
9. **Documentation (`README.md` + `docs/DELIVERY-MODEL.md`)**
   - Setup, env vars (`.env.example`), local dev, PostgreSQL migrations, S3 setup, and frontend connection contract (`CMS_API_URL`, `CMS_SITE_ID`, `CMS_API_TOKEN`, webhook verification snippet).
   - Explicitly document the **two delivery tracks**:
     - **Internal Track (Steering-hosted):** Centrally operated under `nav-os`, continuously updated from `steering-cms`.
     - **External Client Track (Handover):** Dedicated instance packaged from a tagged version with client-only site access, complete setup/dependency docs, and clear ownership boundary (client owns updates post-handover; MIT license keeps Steering core IP clean).

Start now with Step 1: read-only inspection and the proposed implementation plan.
