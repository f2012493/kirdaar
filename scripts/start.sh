#!/bin/bash
# Railway entrypoint: the Kirdaar API (Python) on an internal port, the studio server (Node) in front on $PORT.
# If either process exits, the container exits, and Railway restarts it.
set -euo pipefail
cd "$(dirname "$0")/.."
API_PORT="${KIRDAAR_API_PORT:-8788}"
export DATA_DIR="${DATA_DIR:-/data/studio}"
export KIRDAAR_DB_PATH="${KIRDAAR_DB_PATH:-/data/kirdaar.db}"
mkdir -p "$DATA_DIR" "$(dirname "$KIRDAAR_DB_PATH")"
if ! grep -qs " ${DATA_DIR%%/studio} " /proc/mounts 2>/dev/null && [ "${KIRDAAR_ALLOW_EPHEMERAL:-}" != "1" ]; then
  echo "WARNING: ${DATA_DIR%%/studio} is not a mounted volume. Wallets, accounts and renders will be lost on redeploy." >&2
fi
HOST=127.0.0.1 PORT="$API_PORT" python3 -m backend.server &
export KIRDAAR_API_INTERNAL="http://127.0.0.1:$API_PORT"
(cd studio && HOST="${HOST:-0.0.0.0}" exec node server.mjs) &
wait -n
echo "a process exited; stopping the container so Railway restarts it" >&2
exit 1
