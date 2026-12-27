#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies..."
  pnpm install
fi

PORT="${PORT:-5173}"
echo "Starting ArcGIS Solutions AI Validator on http://localhost:${PORT} ..."
exec pnpm run dev -- --port "$PORT" --open
