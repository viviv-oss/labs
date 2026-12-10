#!/usr/bin/env bash
# Drive Ozo Session Scatter Tauri app via loopback HTTP (127.0.0.1:5191).
# App must be running (Session booted). Click the window once if AudioContext is suspended.
set -euo pipefail
BASE="${SESSION_API:-http://127.0.0.1:5191}"

cmd="${1:-status}"
shift || true

case "$cmd" in
  status|s)
    curl -sS "$BASE/status" | python3 -m json.tool
    ;;
  resume)
    curl -sS -X POST "$BASE/resume" | python3 -m json.tool
    ;;
  build)
    curl -sS -X POST "$BASE/build" -H 'content-type: application/json' \
      -d "{\"count\":${1:-20}}" | python3 -m json.tool
    ;;
  play)
    curl -sS -X POST "$BASE/play" -H 'content-type: application/json' \
      -d "{\"barsPerScene\":${1:-2}}" | python3 -m json.tool
    ;;
  stop)
    curl -sS -X POST "$BASE/stop" | python3 -m json.tool
    ;;
  scene)
    idx="${1:?scene index 0-4}"
    curl -sS -X POST "$BASE/scene/$idx" | python3 -m json.tool
    ;;
  advance)
    curl -sS -X POST "$BASE/advance" | python3 -m json.tool
    ;;
  events)
    echo "SSE from $BASE/events (Ctrl-C to stop)"
    curl -sSN "$BASE/events"
    ;;
  demo)
    # build scatter → play song
    curl -sS -X POST "$BASE/resume" >/dev/null
    curl -sS -X POST "$BASE/build" -H 'content-type: application/json' -d '{"count":20}' | python3 -m json.tool
    curl -sS -X POST "$BASE/play" -H 'content-type: application/json' -d '{"barsPerScene":2}' | python3 -m json.tool
    ;;
  *)
    cat <<EOF
Usage: $0 <cmd>
  status | resume | build [count] | play [bars] | stop
  scene <0-4> | advance | events | demo
Env: SESSION_API=$BASE
EOF
    exit 1
    ;;
esac
