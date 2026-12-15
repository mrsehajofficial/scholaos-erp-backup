#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${1:-./backups}"
DB_NAME="${DB_NAME:-erp_dev}"
DB_USER="${DB_USER:-erp_owner}"
DB_HOST="${DB_HOST:-127.0.0.1}"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
mkdir -p "${BACKUP_DIR}"
OUT_FILE="${BACKUP_DIR}/${DB_NAME}_${TIMESTAMP}.dump"

PGPASSWORD="${PGPASSWORD:-erp_owner_dev_pass}" pg_dump \
  -h "${DB_HOST}" \
  -U "${DB_USER}" \
  -Fc \
  -f "${OUT_FILE}" \
  "${DB_NAME}"

echo "Backup written to ${OUT_FILE}"
