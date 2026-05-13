#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ ! -x "$ROOT_DIR/backend/.venv/bin/python" || ! -d "$ROOT_DIR/frontend/node_modules" ]]; then
  "$ROOT_DIR/scripts/bootstrap.sh"
fi

cd "$ROOT_DIR/backend"
"$ROOT_DIR/backend/.venv/bin/python" -m pytest

cd "$ROOT_DIR/frontend"
npm run build
