#!/usr/bin/env bash
# Stop CSBS background services and free ports 8000 / 5173.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN_DIR="$ROOT/.run"

stop_pid_file() {
  local name="$1"
  local file="$RUN_DIR/${name}.pid"
  if [[ ! -f "$file" ]]; then
    return 0
  fi
  local pid
  pid="$(tr -d '[:space:]' <"$file")"
  rm -f "$file"
  if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
    echo "Stopping $name (PID $pid)"
    kill "$pid" 2>/dev/null || kill -9 "$pid" 2>/dev/null || true
  fi
}

stop_port() {
  local port="$1"
  if ! command -v lsof >/dev/null 2>&1; then
    return 0
  fi
  local pids
  pids="$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null || true)"
  if [[ -z "$pids" ]]; then
    return 0
  fi
  while read -r pid; do
    [[ -z "$pid" ]] && continue
    echo "Stopping process on port $port (PID $pid)"
    kill "$pid" 2>/dev/null || kill -9 "$pid" 2>/dev/null || true
  done <<<"$pids"
}

stop_pid_file web
stop_pid_file api
stop_pid_file frontend
stop_port 8000
stop_port 5173

echo "Done."
