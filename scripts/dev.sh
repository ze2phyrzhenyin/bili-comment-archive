#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ ! -x "$ROOT_DIR/backend/.venv/bin/python" || ! -d "$ROOT_DIR/frontend/node_modules" ]]; then
  "$ROOT_DIR/scripts/bootstrap.sh"
fi

find_port() {
  "$ROOT_DIR/backend/.venv/bin/python" - "$1" <<'PY'
import socket
import sys

start = int(sys.argv[1])
for port in range(start, start + 100):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind(("127.0.0.1", port))
        except OSError:
            continue
    print(port)
    break
else:
    raise SystemExit(f"No free port found from {start}")
PY
}

BACKEND_PORT="$(find_port "${BACKEND_PORT:-8000}")"
FRONTEND_PORT="$(find_port "${FRONTEND_PORT:-5173}")"
BACKEND_URL="http://127.0.0.1:${BACKEND_PORT}"
FRONTEND_URL="http://127.0.0.1:${FRONTEND_PORT}"

backend_pid=""
frontend_pid=""

cleanup() {
  if [[ -n "$frontend_pid" ]]; then
    kill "$frontend_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$backend_pid" ]]; then
    kill "$backend_pid" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

cd "$ROOT_DIR/backend"
"$ROOT_DIR/backend/.venv/bin/python" -m uvicorn app.main:app --reload --host 127.0.0.1 --port "$BACKEND_PORT" &
backend_pid="$!"

cd "$ROOT_DIR/frontend"
VITE_API_PROXY_TARGET="$BACKEND_URL" npm run dev -- --host 127.0.0.1 --port "$FRONTEND_PORT" &
frontend_pid="$!"

echo "Backend:  $BACKEND_URL"
echo "Frontend: $FRONTEND_URL"

while true; do
  if ! kill -0 "$backend_pid" >/dev/null 2>&1; then
    wait "$backend_pid"
    exit $?
  fi
  if ! kill -0 "$frontend_pid" >/dev/null 2>&1; then
    wait "$frontend_pid"
    exit $?
  fi
  sleep 1
done
