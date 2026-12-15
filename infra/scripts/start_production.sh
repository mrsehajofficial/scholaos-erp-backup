#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
WEB_DIR="$ROOT_DIR/web"
PROJECT_CACHE_DIR="${PROJECT_CACHE_DIR:-$HOME/.cache/projects/$(basename "$ROOT_DIR")-$(readlink -f "$ROOT_DIR" | sha1sum | cut -c1-8)}"

if [ ! -f "$ROOT_DIR/.env.production" ]; then
  echo "ERROR: Missing $ROOT_DIR/.env.production (copy from .env.production.example and set real secrets)." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
source "$ROOT_DIR/.env.production"
set +a

export PYTHONPYCACHEPREFIX="$PROJECT_CACHE_DIR/pycache"

echo "[1/4] Applying database migrations..."
cd "$BACKEND_DIR"
"$PROJECT_CACHE_DIR/venv/bin/alembic" upgrade head

echo "[2/4] Bootstrapping RBAC catalog and initial Super Admin..."
PYTHONPATH=. "$PROJECT_CACHE_DIR/venv/bin/python" scripts/bootstrap_superadmin.py

echo "[3/4] Starting FastAPI production server (4 workers, no reload)..."
"$PROJECT_CACHE_DIR/venv/bin/uvicorn" app.main:app --host 0.0.0.0 --port 8000 --workers 4 &
BACKEND_PID=$!

echo "[4/4] Starting Next.js production server..."
cd "$WEB_DIR"
npm run start &
WEB_PID=$!

trap 'kill "$BACKEND_PID" "$WEB_PID" 2>/dev/null || true' EXIT
wait
