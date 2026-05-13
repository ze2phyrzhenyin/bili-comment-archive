#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ ! -x "$ROOT_DIR/backend/.venv/bin/python" || ! -d "$ROOT_DIR/frontend/node_modules" ]]; then
  "$ROOT_DIR/scripts/bootstrap.sh"
fi

cd "$ROOT_DIR/frontend"
npm run build

echo "Built frontend/dist. FastAPI will serve it from http://127.0.0.1:8000 when the backend starts."
