#!/bin/bash
set -euo pipefail

mc alias set local http://minio:9000 "${MINIO_ROOT_USER}" "${MINIO_ROOT_PASSWORD}"
mc mb --ignore-existing "local/${MEDIA_STORAGE_BUCKET}"
mc admin user add local "${MEDIA_STORAGE_ACCESS_KEY_ID}" "${MEDIA_STORAGE_SECRET_ACCESS_KEY}" || true
mc admin policy create local cms-media-app /etc/minio/policy.json || mc admin policy add local cms-media-app /etc/minio/policy.json || true
mc admin policy attach local cms-media-app --user "${MEDIA_STORAGE_ACCESS_KEY_ID}" || mc admin policy set local cms-media-app user="${MEDIA_STORAGE_ACCESS_KEY_ID}" || true
