#!/usr/bin/env bash
set -euo pipefail

OUT_DIR="${1:-$HOME/.cache/projects/ERP-b55067e7/backups}"
mkdir -p "$OUT_DIR"
OUT_FILE="$OUT_DIR/erp_prod_deploy_$(date +%Y%m%d_%H%M%S).sql"

echo "Exporting erp_prod to $OUT_FILE ..."
sudo -u postgres pg_dump --no-owner --no-privileges -d erp_prod > "$OUT_FILE"
ls -lh "$OUT_FILE"
echo "Done. Copy to VPS with:"
echo "  scp \"$OUT_FILE\" root@187.127.159.238:/opt/erp/erp_prod.sql"
