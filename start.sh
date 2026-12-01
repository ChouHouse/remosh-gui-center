#!/bin/sh
# Remogui on this computer, without Docker (Linux, macOS). Needs Node.js 22.13+.
#   ./start.sh [--port 8080] [--lan] [--password <pw>] [--no-open] [--help]
# Everything else is in scripts/start-local.mjs.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "[Remogui] Node.js is not installed. Get the LTS version (22 or newer) from https://nodejs.org/"
  exit 1
fi
if ! node -e "process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)" 2>/dev/null; then
  echo "[Remogui] Node.js 22.13 or newer is needed; this is $(node -v). Get the LTS version from https://nodejs.org/"
  exit 1
fi
exec node scripts/start-local.mjs "$@"
