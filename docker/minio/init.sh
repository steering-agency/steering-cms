#!/bin/bash
# Creates one bucket and the storage identities for it. Needs the root
# credentials; the CMS never gets them. Every step must succeed. Safe to run
# again.
#
#   app      the CMS: read, write and delete in this bucket
#   backup   backups: list and read only
#   restore  a restore into this bucket: list, read and write, no delete
#
# An identity whose access key is not set is skipped.
set -euo pipefail

: "${MINIO_ROOT_USER:?set the root user}"
: "${MINIO_ROOT_PASSWORD:?set the root password}"
: "${MEDIA_STORAGE_BUCKET:?set the bucket}"
policies="$(dirname "$0")"

app="${MEDIA_STORAGE_ACCESS_KEY_ID:-}"
backup="${MEDIA_BACKUP_ACCESS_KEY_ID:-}"
restore="${MEDIA_RESTORE_ACCESS_KEY_ID:-}"

if [ -z "$app$backup$restore" ]; then
  echo "No access key is set: nothing to create." >&2
  exit 1
fi
# One key with two roles would hold the permissions of both.
seen=" $MINIO_ROOT_USER "
for key in $app $backup $restore; do
  case "$seen" in
    *" $key "*)
      echo "Each identity needs its own access key, and none may be the root user." >&2
      exit 1
      ;;
  esac
  seen="$seen$key "
done

mc alias set local "${MINIO_URL:-http://minio:9000}" "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
mc mb --ignore-existing "local/$MEDIA_STORAGE_BUCKET"

identity() {
  local role=$1 key=$2 secret=$3
  [ -n "$key" ] || return 0
  if [ -z "$secret" ]; then
    echo "The $role access key has no secret." >&2
    return 1
  fi
  local name="cms-media-$role-$MEDIA_STORAGE_BUCKET"
  local template
  template=$(<"$policies/policy-$role.json")
  echo "${template//__BUCKET__/$MEDIA_STORAGE_BUCKET}" >"/tmp/$name.json"
  mc admin user add local "$key" "$secret"
  mc admin policy create local "$name" "/tmp/$name.json"
  mc admin policy attach local "$name" --user "$key"
}

identity app "$app" "${MEDIA_STORAGE_SECRET_ACCESS_KEY:-}"
identity backup "$backup" "${MEDIA_BACKUP_SECRET_ACCESS_KEY:-}"
identity restore "$restore" "${MEDIA_RESTORE_SECRET_ACCESS_KEY:-}"
echo "Storage is set up for bucket $MEDIA_STORAGE_BUCKET."
