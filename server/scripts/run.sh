#!/usr/bin/env bash
# Start or stop the whole local stack: Qdrant, API, worker, console, and the Tailscale link.
#   server/scripts/run.sh start | demo | stop [name] | restart <name> | status | logs
# `demo` is `start` with a production build of the console: no dev badge or error overlay, and every
# page is ready on the first click. `WEB=prod run.sh restart web` rebuilds it; plain `restart web` is dev.
#
# The link: start always shares the stack at https://<mac>.<tailnet>.ts.net through Tailscale Funnel, with the
# console at / and the API at /api on one origin, so phones get the https they need for the camera. It's public,
# so a full stop takes it down too. LINK=serve keeps it inside the tailnet, LINK=off skips it.
#   run.sh stop link | restart link   # just the link
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LOGS="$ROOT/data/logs"
PIDS="$ROOT/data/pids"
mkdir -p "$LOGS" "$PIDS"

start_one() {  # name, dir, command...
  local name=$1 dir=$2; shift 2
  if [[ -f "$PIDS/$name.pid" ]] && kill -0 "$(cat "$PIDS/$name.pid")" 2>/dev/null; then
    echo "$name already running (pid $(cat "$PIDS/$name.pid"))"; return
  fi
  # Record the detached service itself. A shell backgrounding an AND-list can
  # exit with a different PID while its server keeps listening on the port.
  python3 - "$dir" "$LOGS/$name.log" "$PIDS/$name.pid" "$@" <<'PYTHON'
from pathlib import Path
import subprocess
import sys
cwd, logfile, pidfile, *command = sys.argv[1:]
with open(logfile, "ab") as log:
    proc = subprocess.Popen(command, cwd=cwd, stdin=subprocess.DEVNULL, stdout=log,
                            stderr=subprocess.STDOUT, start_new_session=True)
Path(pidfile).write_text(str(proc.pid) + "\n")
PYTHON
  echo "started $name (pid $(cat "$PIDS/$name.pid")), log: data/logs/$name.log"
}

killtree() {  # pid, signal: a process and all its descendants (uv runs python as a grandchild)
  local p=$1 sig=$2 c
  for c in $(pgrep -P "$p" 2>/dev/null); do killtree "$c" "$sig"; done
  kill -"$sig" "$p" 2>/dev/null || true
}

stop_one() {
  local name=$1
  if [[ -f "$PIDS/$name.pid" ]]; then
    local pid; pid=$(cat "$PIDS/$name.pid")
    if kill -0 "$pid" 2>/dev/null; then
      local kids; kids=$(pgrep -P "$pid" 2>/dev/null || true; for k in $(pgrep -P "$pid" 2>/dev/null || true); do pgrep -P "$k" || true; done)
      killtree "$pid" TERM
      for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
      killtree "$pid" KILL
      for k in $kids; do kill -KILL "$k" 2>/dev/null || true; done
      echo "stopped $name"
    fi
    rm -f "$PIDS/$name.pid"
  fi
}

start_worker() {
  # Kept alive: the worker has twice died without a word (likely macOS ending it under memory pressure), which
  # leaves alert clips unindexed and meter events unsent. The exit code lands in the log (137 = killed).
  start_one worker "$ROOT/server" bash -c 'while :; do uv run python -m momentsearch.worker; c=$?; echo "$(date "+%F %T") worker exited with code $c, restarting in 2 s"; sleep 2; done'
}

TS_BIN=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)

link_host() {  # this Mac's tailnet name, empty when Tailscale isn't running or signed in
  "$TS_BIN" status --json 2>/dev/null | python3 -c 'import json,sys
d = json.load(sys.stdin)
print(d["Self"]["DNSName"].rstrip(".") if d.get("BackendState") == "Running" else "")' 2>/dev/null || true
}

link_up() {
  local mode=${LINK:-funnel} host
  [[ "$mode" == "off" ]] && { echo "link: skipped (LINK=off)"; return 0; }
  [[ "$mode" == "funnel" || "$mode" == "serve" ]] || { echo "LINK must be funnel, serve or off"; exit 2; }
  host=$(link_host)
  if [[ -z "$host" ]]; then
    echo "link: Tailscale isn't running or signed in, so local only. Open Tailscale, then: run.sh restart link"
    return 0
  fi
  # Going tailnet-only has to clear a public Funnel first; funnel mode is idempotent, so a re-run never blips phones.
  [[ "$mode" == "serve" ]] && { "$TS_BIN" funnel reset >/dev/null 2>&1 || true; }
  if "$TS_BIN" "$mode" --bg --yes --set-path /api http://127.0.0.1:8000 >/dev/null 2>&1 \
     && "$TS_BIN" "$mode" --bg --yes --set-path / http://127.0.0.1:3100 >/dev/null 2>&1; then
    if [[ "$mode" == "funnel" ]]; then echo "link up (public): https://$host"; else echo "link up (tailnet only): https://$host"; fi
  else
    echo "link: Tailscale refused it (is Funnel allowed for this Mac?). Local only; retry: run.sh restart link"
  fi
}

link_down() {
  "$TS_BIN" funnel reset >/dev/null 2>&1 || true
  "$TS_BIN" serve reset >/dev/null 2>&1 || true
  echo "link off"
}

start_web() {
  if [[ "${WEB:-dev}" == "prod" ]]; then
    echo "building the console..."
    (cd "$ROOT/web" && npx next build >>"$LOGS/web.log" 2>&1) || { echo "console build failed, see data/logs/web.log"; exit 1; }
    start_one web "$ROOT/web" npx next start -p 3100
  else
    start_one web "$ROOT/web" npm run dev -- -p 3100
  fi
}

case "${1:-start}" in
  demo)
    WEB=prod exec "$0" start
    ;;
  start)
    (cd "$ROOT" && docker compose up -d qdrant >/dev/null) && echo "qdrant up on 127.0.0.1:6333"
    start_one api "$ROOT/server" uv run uvicorn momentsearch.api.app:app --host 127.0.0.1 --port 8000
    start_worker
    if [[ "${NO_WEB:-0}" != "1" ]]; then
      start_web
    fi
    link_up
    echo "console: http://localhost:3100   api: http://localhost:8000/health"
    ;;
  stop)
    case "${2:-}" in
      "") link_down; stop_one web; stop_one worker; stop_one api ;;
      link) link_down ;;
      *) stop_one "$2" ;;
    esac
    ;;
  restart)  # restart one service: run.sh restart api|worker|web|link
    name=${2:?usage: run.sh restart api|worker|web|link}
    [[ "$name" == "link" ]] || stop_one "$name"
    case "$name" in
      api) start_one api "$ROOT/server" uv run uvicorn momentsearch.api.app:app --host 127.0.0.1 --port 8000 ;;
      worker) start_worker ;;
      web) start_web ;;
      link) link_up ;;
    esac
    ;;
  status)
    for n in api worker web; do
      if [[ -f "$PIDS/$n.pid" ]] && kill -0 "$(cat "$PIDS/$n.pid")" 2>/dev/null; then echo "$n: running"; else echo "$n: stopped"; fi
    done
    pub=$("$TS_BIN" funnel status 2>/dev/null | grep -m1 '^https://' || true)
    echo "link: ${pub:-off}"
    curl -s --max-time 2 localhost:8000/health || echo "api not answering"
    echo
    ;;
  logs)
    tail -n 40 -f "$LOGS"/api.log "$LOGS"/worker.log
    ;;
  *) echo "usage: $0 start|demo|stop|restart|status|logs"; exit 1 ;;
esac
