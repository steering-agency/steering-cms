# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

ARG NODE_IMAGE=node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54

FROM ${NODE_IMAGE} AS base
RUN npm install -g pnpm@12.23.0
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
ARG PAYLOAD_SECRET=build-time-placeholder-secret-value-32ch
ARG DATABASE_URI=postgres://cms:build@127.0.0.1:5432/cms
ARG CMS_PUBLIC_URL=http://localhost:3000
ARG CMS_INSTANCE_ID=build
ENV PAYLOAD_SECRET=$PAYLOAD_SECRET
ENV DATABASE_URI=$DATABASE_URI
ENV CMS_PUBLIC_URL=$CMS_PUBLIC_URL
ENV CMS_INSTANCE_ID=$CMS_INSTANCE_ID
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM deps AS migrate
# Backups and restores run from this image. `pg_dump` must have the server's
# major version, and this Alpine release has no PostgreSQL 16 client, so it
# comes from an earlier one.
RUN apk add --no-cache age \
  && apk add --no-cache postgresql16-client \
    --repository=https://dl-cdn.alpinelinux.org/alpine/v3.22/main \
  && pg_dump --version | grep -q ' 16\.'
COPY . .
# A new named volume copies this ownership, whichever image mounts it first.
RUN mkdir -p /app/media /app/backups /app/offsite \
  && chown node:node /app/media /app/backups /app/offsite
ENV NODE_ENV=production
# What this image is. A backup records both.
ARG APP_VERSION=dev
ARG VCS_REF=unknown
ARG SOURCE_URL=https://github.com/steering-agency/steering-cms
ENV APP_VERSION=$APP_VERSION
ENV APP_REVISION=$VCS_REF
LABEL org.opencontainers.image.source=$SOURCE_URL
LABEL org.opencontainers.image.version=$APP_VERSION
LABEL org.opencontainers.image.revision=$VCS_REF
USER node
CMD ["pnpm", "migrate"]

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
ARG SOURCE_URL=https://github.com/steering-agency/steering-cms
ARG VCS_REF=unknown
ENV APP_REVISION=$VCS_REF
LABEL org.opencontainers.image.source=$SOURCE_URL
LABEL org.opencontainers.image.version=$APP_VERSION
LABEL org.opencontainers.image.revision=$VCS_REF
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# A new named volume copies this ownership, so the node user can write uploads.
RUN mkdir -p /app/media && chown node:node /app/media
USER node
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/healthz || exit 1
CMD ["node", "server.js"]
