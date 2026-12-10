#!/usr/bin/env bash
# Share the console on a public https link through Tailscale Funnel (or only inside the tailnet with "serve").
#   server/scripts/tailscale_up.sh            # public: https://<mac>.<tailnet>.ts.net (Funnel)
#   server/scripts/tailscale_up.sh serve      # tailnet only
#   server/scripts/tailscale_down.sh          # turn it off
#
# One origin for everything: / is the console (:3100) and /api is the API (:8000, prefix stripped),
# so the phone camera page gets a real certificate and can open the camera.
set -euo pipefail
MODE=${1:-funnel}
[[ "$MODE" == "funnel" || "$MODE" == "serve" ]] || { echo "usage: $0 [funnel|serve]"; exit 2; }
TS=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)

curl -sf -o /dev/null http://127.0.0.1:8000/health || echo "warning: the API isn't answering on :8000 yet (server/scripts/run.sh start)"
curl -sf -o /dev/null http://127.0.0.1:3100/ || echo "warning: the console isn't answering on :3100 yet"

"$TS" "$MODE" --bg --yes --set-path /api http://127.0.0.1:8000 >/dev/null
"$TS" "$MODE" --bg --yes --set-path / http://127.0.0.1:3100 >/dev/null

HOST=$("$TS" status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')
echo
echo "Console:  https://$HOST/"
echo "API:      https://$HOST/api/health"
[[ "$MODE" == "funnel" ]] && echo "This link is public. Turn it off after the demo: server/scripts/tailscale_down.sh"
"$TS" "$MODE" status 2>/dev/null | sed 's/^/  /' || true
