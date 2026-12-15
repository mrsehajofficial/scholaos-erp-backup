#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

mkdir -p db_snapshots

echo "[1/3] Dumping erp_prod PostgreSQL database (RLS admin bypass, excluding active tokens)..."
PGOPTIONS="-c app.is_platform_admin=true" \
PGPASSWORD="${PGPASSWORD:-erp_owner_dev_pass}" \
pg_dump -h "${PGHOST:-127.0.0.1}" -U "${PGUSER:-erp_owner}" \
  --enable-row-security \
  --no-owner \
  --no-acl \
  --exclude-table-data=refresh_tokens \
  --exclude-table-data=user_sessions \
  "${PGDATABASE:-erp_prod}" | gzip -9 > db_snapshots/erp_prod_latest.sql.gz

ls -lh db_snapshots/erp_prod_latest.sql.gz

echo "[2/3] Staging codebase + database snapshot..."
git add -A
if git diff --cached --quiet; then
  echo "No changes since last backup."
else
  TS="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  git commit -m "chore(backup): full code + erp_prod snapshot ($TS)"
fi

echo "[3/3] Pushing to private GitHub remote..."
git push -u origin main
echo "Backup complete."
