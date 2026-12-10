#!/usr/bin/env bash
# Stop sharing the console through Tailscale (undoes tailscale_up.sh).
set -euo pipefail
TS=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
"$TS" funnel reset >/dev/null 2>&1 || true
"$TS" serve reset
echo "Tailscale sharing is off."
