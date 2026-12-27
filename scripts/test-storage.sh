#!/bin/bash
# A disposable S3 server for the operations tests, set up with
# docker/minio/init.sh as an operator would: a source bucket with application and
# backup keys, and a target bucket with application and restore keys. The keys
# are random and exist only as long as the container. For tests only.
#
#   scripts/test-storage.sh <container-name> <endpoint> [docker-network]
#
# Prints the OPS_S3_* settings the tests read, one NAME=value per line.
# TEST_LABEL, if set, labels every container.
set -euo pipefail

name="${1:?container name}"
endpoint="${2:?endpoint the tests and the setup use}"
network="${3:-host}"
root="$(cd "$(dirname "$0")/.." && pwd)"
MINIO_IMAGE=cgr.dev/chainguard/minio@sha256:0e37bf3b452dbea1f62d0782961a91304e051460f3b87cfd6bc65a5acdd66560
MC_IMAGE=cgr.dev/chainguard/minio-client@sha256:d2817986e3aae7ba8d7e2bbbd39f190a08efa787183dedac8b027aa4e614a453

label=()
[ -n "${TEST_LABEL:-}" ] && label=(--label "$TEST_LABEL")
random() { openssl rand -hex 16; }

export MINIO_ROOT_USER=ops-root
MINIO_ROOT_PASSWORD="$(random)"
export MINIO_ROOT_PASSWORD
docker run -d --name "$name" ${label[@]+"${label[@]}"} --network "$network" \
  --tmpfs /data -e MINIO_ROOT_USER -e MINIO_ROOT_PASSWORD \
  "$MINIO_IMAGE" server /data >/dev/null

# Runs the real setup once the server answers.
setup() {
  docker run --rm ${label[@]+"${label[@]}"} --network "$network" \
    -v "$root/docker/minio:/etc/minio:ro" \
    -e MINIO_URL="$endpoint" -e MINIO_ROOT_USER -e MINIO_ROOT_PASSWORD \
    "$@" --entrypoint /bin/bash "$MC_IMAGE" -c '
      for ((try = 0; try < 60; try++)); do
        mc alias set probe "$MINIO_URL" "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null 2>&1 && break
        sleep 1
      done
      exec /bin/bash /etc/minio/init.sh' >&2
}

source_bucket=cms-source
target_bucket=cms-target
export APP_SECRET BACKUP_SECRET TARGET_APP_SECRET RESTORE_SECRET
APP_SECRET="$(random)"
BACKUP_SECRET="$(random)"
TARGET_APP_SECRET="$(random)"
RESTORE_SECRET="$(random)"

setup -e MEDIA_STORAGE_BUCKET="$source_bucket" \
  -e MEDIA_STORAGE_ACCESS_KEY_ID=source-app \
  -e MEDIA_STORAGE_SECRET_ACCESS_KEY="$APP_SECRET" \
  -e MEDIA_BACKUP_ACCESS_KEY_ID=source-backup \
  -e MEDIA_BACKUP_SECRET_ACCESS_KEY="$BACKUP_SECRET"
setup -e MEDIA_STORAGE_BUCKET="$target_bucket" \
  -e MEDIA_STORAGE_ACCESS_KEY_ID=target-app \
  -e MEDIA_STORAGE_SECRET_ACCESS_KEY="$TARGET_APP_SECRET" \
  -e MEDIA_RESTORE_ACCESS_KEY_ID=target-restore \
  -e MEDIA_RESTORE_SECRET_ACCESS_KEY="$RESTORE_SECRET"

cat <<SETTINGS
OPS_S3_ENDPOINT=$endpoint
OPS_S3_ROOT_ACCESS_KEY=$MINIO_ROOT_USER
OPS_S3_ROOT_SECRET_KEY=$MINIO_ROOT_PASSWORD
OPS_S3_SOURCE_BUCKET=$source_bucket
OPS_S3_APP_ACCESS_KEY=source-app
OPS_S3_APP_SECRET_KEY=$APP_SECRET
OPS_S3_BACKUP_ACCESS_KEY=source-backup
OPS_S3_BACKUP_SECRET_KEY=$BACKUP_SECRET
OPS_S3_TARGET_BUCKET=$target_bucket
OPS_S3_TARGET_APP_ACCESS_KEY=target-app
OPS_S3_TARGET_APP_SECRET_KEY=$TARGET_APP_SECRET
OPS_S3_RESTORE_ACCESS_KEY=target-restore
OPS_S3_RESTORE_SECRET_KEY=$RESTORE_SECRET
SETTINGS
