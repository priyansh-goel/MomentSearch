#!/usr/bin/env bash
# Start or stop the whole local stack: Qdrant, API, worker, console.
#   server/scripts/run.sh start | demo | stop [name] | restart <name> | status | logs
# `demo` is `start` with a production build of the console: no dev badge or error overlay, and every
# page is ready on the first click. `WEB=prod run.sh restart web` rebuilds it; plain `restart web` is dev.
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
  # Detach fully (stdin, stdout, stderr) so callers piping this script's output never hang on it.
  (cd "$dir" && nohup "$@" </dev/null >>"$LOGS/$name.log" 2>&1 & echo $! >"$PIDS/$name.pid") </dev/null >/dev/null 2>&1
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
      local kids; kids=$(pgrep -P "$pid" 2>/dev/null; for k in $(pgrep -P "$pid" 2>/dev/null); do pgrep -P "$k"; done)
      killtree "$pid" TERM
      for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
      killtree "$pid" KILL
      for k in $kids; do kill -KILL "$k" 2>/dev/null || true; done
      echo "stopped $name"
    fi
    rm -f "$PIDS/$name.pid"
  fi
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
    start_one worker "$ROOT/server" uv run python -m momentsearch.worker
    if [[ "${NO_WEB:-0}" != "1" ]]; then
      start_web
    fi
    echo "console: http://localhost:3100   api: http://localhost:8000/health"
    ;;
  stop)
    if [[ -n "${2:-}" ]]; then stop_one "$2"; else stop_one web; stop_one worker; stop_one api; fi
    ;;
  restart)  # restart one service: run.sh restart api|worker|web
    name=${2:?usage: run.sh restart api|worker|web}
    stop_one "$name"
    case "$name" in
      api) start_one api "$ROOT/server" uv run uvicorn momentsearch.api.app:app --host 127.0.0.1 --port 8000 ;;
      worker) start_one worker "$ROOT/server" uv run python -m momentsearch.worker ;;
      web) start_web ;;
    esac
    ;;
  status)
    for n in api worker web; do
      if [[ -f "$PIDS/$n.pid" ]] && kill -0 "$(cat "$PIDS/$n.pid")" 2>/dev/null; then echo "$n: running"; else echo "$n: stopped"; fi
    done
    curl -s --max-time 2 localhost:8000/health || echo "api not answering"
    echo
    ;;
  logs)
    tail -n 40 -f "$LOGS"/api.log "$LOGS"/worker.log
    ;;
  *) echo "usage: $0 start|demo|stop|restart|status|logs"; exit 1 ;;
esac
