#!/usr/bin/env bash
# Builds the release images and proves that they install, upgrade, back up,
# restore and refuse unsafe settings. It publishes nothing: no registry login,
# no push, no tag. The images are removed again.
#
#   bash scripts/verify-release.sh
#
#   REF           what to build (default HEAD; committed files only)
#   PREVIOUS_REF  the release to upgrade from and roll back to
#   PLATFORM      for example linux/amd64 (default: this machine's)
#   KEEP=1        keep containers, volumes and images for inspection
#
# Needs Docker, git and the history that holds PREVIOUS_REF.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
REF=${REF:-HEAD}
PREVIOUS_REF=${PREVIOUS_REF:-6cf5fa4f88f8174eaf958301bf4aac3834b014b7}
PLATFORM=${PLATFORM:-}
POSTGRES_IMAGE=postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a
NODE_IMAGE=node:24-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54

ID="cms-verify-$(openssl rand -hex 3)"
LABEL="steering-cms.verify=$ID"
WORK=$(mktemp -d)
RUNTIME="$ID-runtime"
MIGRATE="$ID-migrate"
OLD_RUNTIME="$ID-old-runtime"
OLD_MIGRATE="$ID-old-migrate"

SECRET=$(openssl rand -hex 32)
SERVER_KEY=$(openssl rand -base64 32)

say() { printf '\n== %s\n' "$*"; }
die() {
  echo "FAILED: $*" >&2
  exit 1
}

cleanup() {
  local code=$?
  if [ "${KEEP:-}" != 1 ]; then
    ids=$(docker ps -aq --filter "label=$LABEL")
    [ -z "$ids" ] || docker rm -f -v $ids >/dev/null
    for volume in $(docker volume ls -q --filter "label=$LABEL"); do
      docker volume rm "$volume" >/dev/null
    done
    docker network rm "$ID" >/dev/null 2>&1 || true
    for image in "$RUNTIME" "$MIGRATE" "$OLD_RUNTIME" "$OLD_MIGRATE"; do
      docker image rm "$image" >/dev/null 2>&1 || true
    done
  fi
  rm -rf "$WORK"
  [ $code -eq 0 ] || echo "Release verification FAILED (exit $code)." >&2
}
trap cleanup EXIT

build() { # <source folder> <target> <image> <version> <revision>
  docker build ${PLATFORM:+--platform "$PLATFORM"} --target "$2" -t "$3" \
    --label "$LABEL" --build-arg "APP_VERSION=$4" --build-arg "VCS_REF=$5" \
    "$1" >"$WORK/build-$3.log" 2>&1 ||
    { tail -n 40 "$WORK/build-$3.log" >&2; die "build of $3"; }
}

export_source() { # <ref> <folder>
  mkdir -p "$2"
  git -C "$ROOT" archive "$1" | tar -x -C "$2"
}

version_of() { sed -n 's/^  "version": "\(.*\)",$/\1/p' "$1/package.json"; }

# --- images -----------------------------------------------------------------

export_source "$REF" "$WORK/new"
export_source "$PREVIOUS_REF" "$WORK/old"
VERSION=$(version_of "$WORK/new")
REVISION=$(git -C "$ROOT" rev-parse "$REF^{commit}")
[ -n "$VERSION" ] || die "no version in package.json"

say "Building $VERSION at $REVISION"
build "$WORK/new" runtime "$RUNTIME" "$VERSION" "$REVISION"
build "$WORK/new" migrate "$MIGRATE" "$VERSION" "$REVISION"
say "Building the previous release"
build "$WORK/old" runtime "$OLD_RUNTIME" previous previous
build "$WORK/old" migrate "$OLD_MIGRATE" previous previous

say "What the images hold"
inspect() { docker image inspect -f "$2" "$1"; }
for image in "$RUNTIME" "$MIGRATE"; do
  [ "$(inspect "$image" '{{.Config.User}}')" = node ] ||
    die "$image does not run as node"
  [ "$(inspect "$image" '{{index .Config.Labels "org.opencontainers.image.version"}}')" = "$VERSION" ] ||
    die "$image has a wrong version label"
  [ "$(inspect "$image" '{{index .Config.Labels "org.opencontainers.image.revision"}}')" = "$REVISION" ] ||
    die "$image has a wrong revision label"
  if inspect "$image" '{{range .Config.Env}}{{println .}}{{end}}' |
    grep -E '^(PAYLOAD_SECRET|DATABASE_URI|MEDIA_STORAGE_|NEXT_SERVER_ACTIONS)'; then
    die "$image carries settings"
  fi
  docker run --rm --label "$LABEL" --network none --entrypoint sh "$image" -c '
    [ "$(id -u)" != 0 ] || exit 1
    found=$(find /app -path "*/node_modules" -prune -o \( -name ".env" -o \
      -name ".env.*" ! -name ".env.example" -o -name PLAN.md -o -name "*.key" \
      -o -name "*.tar.age" -o -name .git \) -print)
    for folder in docs deploy tests backups media offsite; do
      [ -z "$(ls -A "/app/$folder" 2>/dev/null)" ] || found="$found /app/$folder"
    done
    [ -z "$found" ] || { echo "private or unneeded files: $found"; exit 1; }
  ' || die "$image holds files it must not"
done
docker run --rm --label "$LABEL" --network none --entrypoint sh "$RUNTIME" -c '
  for tool in pg_dump pg_restore psql age pnpm; do
    ! command -v $tool || exit 1
  done' >/dev/null || die "the runtime image has operator tools"
docker run --rm --label "$LABEL" --network none --entrypoint sh "$MIGRATE" -c '
  pg_dump --version | grep -q " 16\." && pg_restore --version | grep -q " 16\." &&
  psql --version | grep -q " 16\." && age --version' >/dev/null ||
  die "the migrate image lacks the backup tools"

# --- a private network with no way out ---------------------------------------

docker network create --internal --label "$LABEL" "$ID" >/dev/null
docker volume create --label "$LABEL" "$ID-state" >/dev/null

docker run -d --name "$ID-pg" --label "$LABEL" --network "$ID" --network-alias pg \
  -e POSTGRES_USER=cms -e POSTGRES_DB=cms -e POSTGRES_HOST_AUTH_METHOD=trust \
  "$POSTGRES_IMAGE" >/dev/null
# Over TCP: during first setup Postgres listens on its socket only.
for _ in $(seq 1 60); do
  docker exec "$ID-pg" pg_isready -h 127.0.0.1 -U cms -d cms >/dev/null 2>&1 && break
  sleep 1
done

sql() { docker exec "$ID-pg" psql -X -q -A -t -v ON_ERROR_STOP=1 -U cms -d "$1" -c "$2"; }
schema() { docker exec "$ID-pg" pg_dump -U cms -d "$1" --schema-only | grep -E -v '^\\(un)?restrict '; }

settings() { # <database>
  printf -- '-e DATABASE_URI=postgres://cms@pg:5432/%s -e PAYLOAD_SECRET=%s ' "$1" "$SECRET"
  printf -- '-e CMS_PUBLIC_URL=https://cms.example.com -e CMS_INSTANCE_ID=verify -e NODE_ENV=production '
}

# A migrate-image command. <database> <image> <volume prefix> [command...]
tool() {
  local db=$1 image=$2 volumes=$3
  shift 3
  docker run --rm -i --label "$LABEL" --network "$ID" $(settings "$db") \
    -v "$volumes-media:/app/media" -v "$volumes-backups:/app/backups" \
    "$image" "$@"
}

volumes() { # <prefix>
  docker volume create --label "$LABEL" "$1-media" >/dev/null
  docker volume create --label "$LABEL" "$1-backups" >/dev/null
}

start() { # <database> <runtime image> <volume prefix>
  docker rm -f "$ID-cms" >/dev/null 2>&1 || true
  docker run -d --name "$ID-cms" --label "$LABEL" --network "$ID" --network-alias cms \
    $(settings "$1") -e "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=$SERVER_KEY" \
    -v "$3-media:/app/media" "$2" >/dev/null
}
stop() {
  docker logs "$ID-cms" >"$WORK/last-server.log" 2>&1 || true
  docker rm -f "$ID-cms" >/dev/null
}

http() {
  docker run --rm --label "$LABEL" --network "$ID" -u 0 \
    -v "$ID-state:/state" -v "$ROOT/scripts/verify-release.mjs:/verify.mjs:ro" \
    "$NODE_IMAGE" node /verify.mjs "$@" ||
    { docker logs --tail 60 "$ID-cms" >&2 || true; die "step $1"; }
}

# --- a fresh installation ----------------------------------------------------

say "Fresh installation"
sql cms "CREATE DATABASE fresh"
volumes "$ID-fresh"
tool fresh "$MIGRATE" "$ID-fresh" >"$WORK/migrate.log" 2>&1 || die "migrate"
start fresh "$RUNTIME" "$ID-fresh"
http ready
http registration-refused
PASSWORD=$(http owner)
printf '%s\n' "$PASSWORD" |
  tool fresh "$MIGRATE" "$ID-fresh" pnpm ops:admin bootstrap owner@example.com >/dev/null 2>&1 ||
  die "bootstrap"
http create
http check
before=$(schema fresh)
tool fresh "$MIGRATE" "$ID-fresh" >/dev/null 2>&1 || die "second migrate"
[ "$(schema fresh)" = "$before" ] || die "a second migrate changed the schema"
if printf '%s\n' "$PASSWORD" |
  tool fresh "$MIGRATE" "$ID-fresh" pnpm ops:admin bootstrap other@example.com >/dev/null 2>&1; then
  die "a second bootstrap was accepted"
fi
[ "$(sql fresh 'SELECT count(*) FROM users')" = 1 ] || die "bootstrap made a second user"

say "Backup and restore with the images"
tool fresh "$MIGRATE" "$ID-fresh" pnpm ops:backup >"$WORK/backup.log" 2>&1 ||
  { cat "$WORK/backup.log" >&2; die "backup"; }
set_name=$(sed -n 's/.*Verified set \(cms-[^:]*\):.*/\1/p' "$WORK/backup.log")
[ -n "$set_name" ] || die "no set name"
stop
sql cms "CREATE DATABASE restored"
volumes "$ID-restored"
docker run --rm -i --label "$LABEL" --network "$ID" $(settings restored) \
  -v "$ID-restored-media:/app/media" -v "$ID-fresh-backups:/app/backups" \
  "$MIGRATE" pnpm ops:restore "/app/backups/$set_name" >"$WORK/restore.log" 2>&1 ||
  { cat "$WORK/restore.log" >&2; die "restore"; }
start restored "$RUNTIME" "$ID-restored"
http ready
http check
http edit
stop

# --- upgrade from the previous release, and back ----------------------------

say "Upgrade of a populated previous release"
sql cms "CREATE DATABASE upgrade"
volumes "$ID-upgrade"
rm_state() { docker run --rm --label "$LABEL" --network none -u 0 -v "$ID-state:/state" "$NODE_IMAGE" rm -f /state/state.json; }
rm_state
tool upgrade "$OLD_MIGRATE" "$ID-upgrade" >"$WORK/old-migrate.log" 2>&1 || die "previous migrate"
start upgrade "$OLD_RUNTIME" "$ID-upgrade"
http healthy
http owner >/dev/null
http register
http create
stop
tool upgrade "$MIGRATE" "$ID-upgrade" >"$WORK/upgrade.log" 2>&1 ||
  { cat "$WORK/upgrade.log" >&2; die "upgrade"; }
start upgrade "$RUNTIME" "$ID-upgrade"
http ready
http check
http edit
stop

say "The previous release on the new schema"
tool upgrade "$OLD_MIGRATE" "$ID-upgrade" >/dev/null 2>&1 || die "previous migrate on the new schema"
start upgrade "$OLD_RUNTIME" "$ID-upgrade"
http healthy
http check
http edit
stop
start upgrade "$RUNTIME" "$ID-upgrade"
http ready
http check
stop

# --- settings that must be refused -------------------------------------------

say "Unsafe settings are refused"
# The server must either stop or answer no request with success.
refused() { # <expected message> <docker run options...>
  local message=$1
  shift
  docker rm -f "$ID-cms" >/dev/null 2>&1 || true
  docker run -d --name "$ID-cms" --label "$LABEL" --network "$ID" --network-alias cms "$@" >/dev/null
  sleep 8
  if docker exec "$ID-cms" wget -qO- http://127.0.0.1:3000/api/healthz >/dev/null 2>&1; then
    die "served despite: $message"
  fi
  # Not a pipe: `grep -q` stops reading early, which `pipefail` counts as failure.
  local logs
  logs=$(docker logs "$ID-cms" 2>&1)
  grep -qF -- "$message" <<<"$logs" || die "no message: $message"
  stop
}
refused "openssl rand -base64 32" $(settings fresh) "$RUNTIME"
key="-e NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=$SERVER_KEY"
refused "must use https://" $(settings fresh) $key -e CMS_PUBLIC_URL=http://cms.example.com "$RUNTIME"
refused "PAYLOAD_DROP_DATABASE" $(settings fresh) $key -e PAYLOAD_DROP_DATABASE=true "$RUNTIME"
refused "MEDIA_STORAGE_BUCKET" $(settings fresh) $key -e MEDIA_STORAGE_ENDPOINT=http://minio:9000 "$RUNTIME"
refused "PAYLOAD_SECRET" $(settings fresh) $key -e PAYLOAD_SECRET=short "$RUNTIME"

# --- record ------------------------------------------------------------------

say "Verified $VERSION at $REVISION. Nothing was published."
report="runtime image $(inspect "$RUNTIME" '{{.Id}}') $(inspect "$RUNTIME" '{{.Os}}/{{.Architecture}}')
migrate image $(inspect "$MIGRATE" '{{.Id}}') $(inspect "$MIGRATE" '{{.Os}}/{{.Architecture}}')"
echo "$report"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  printf 'Verified %s at %s. Nothing was published.\n\n```\n%s\n```\n' \
    "$VERSION" "$REVISION" "$report" >>"$GITHUB_STEP_SUMMARY"
fi
