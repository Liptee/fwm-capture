#!/usr/bin/env bash
# Start CSBS web stack (production or dev mode).
#
# Usage:
#   ./scripts/start_all.sh              # production: build UI + uvicorn :8000
#   ./scripts/start_all.sh --dev        # API reload + Vite :5173
#   ./scripts/start_all.sh --background # production, detached
#   ./scripts/start_all.sh --dev --background
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

DEV=false
BACKGROUND=false
SKIP_BUILD=false
NO_STOP=false

for arg in "$@"; do
  case "$arg" in
    --dev) DEV=true ;;
    --background) BACKGROUND=true ;;
    --skip-build) SKIP_BUILD=true ;;
    --no-stop) NO_STOP=true ;;
    -h|--help)
      sed -n '2,8p' "$0"
      exit 0
      ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

export PATH="/opt/homebrew/bin:/usr/local/bin:${PATH}"

if [[ "$NO_STOP" == false ]]; then
  "$(dirname "$0")/stop_all.sh" || true
fi

if [[ ! -d .venv ]]; then
  echo "Virtual environment not found. Create it:" >&2
  echo "  python3.10 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt -r requirements-dev.txt" >&2
  exit 1
fi

PYTHON="$ROOT/.venv/bin/python"
mkdir -p .run logs data/recordings data/hsi data/jobs data/exports data/calibration

wait_health() {
  local url="${1:-http://localhost:8000/health}"
  for _ in $(seq 1 20); do
    if curl -sf "$url" >/dev/null 2>&1; then
      echo "Health check OK: $url"
      return 0
    fi
    sleep 0.5
  done
  echo "Health check failed for $url (server may still be starting). See logs/*.log" >&2
}

if [[ "$DEV" == true ]]; then
  if ! command -v npm >/dev/null 2>&1; then
    echo "npm not found. Install Node.js 18+ for --dev mode." >&2
    exit 1
  fi
  if [[ ! -d frontend/node_modules ]]; then
    echo "Installing frontend dependencies..."
    npm --prefix frontend install
  fi

  if [[ "$BACKGROUND" == true ]]; then
    nohup "$PYTHON" -m uvicorn services.web_api.main:app --reload --host 0.0.0.0 --port 8000 \
      >"$ROOT/logs/api.log" 2>"$ROOT/logs/api.err.log" &
    echo $! >"$ROOT/.run/api.pid"
    nohup npm --prefix frontend run dev >"$ROOT/logs/frontend.log" 2>"$ROOT/logs/frontend.err.log" &
    echo $! >"$ROOT/.run/frontend.pid"
    wait_health
    echo ""
    echo "Dev mode running in background."
    echo "  UI:  http://localhost:5173"
    echo "  API: http://localhost:8000"
    echo "Stop with: ./scripts/stop_all.sh"
  else
    echo "Starting API and Vite (Ctrl+C stops both)..."
    trap 'kill 0' EXIT
    "$PYTHON" -m uvicorn services.web_api.main:app --reload --host 0.0.0.0 --port 8000 &
    npm --prefix frontend run dev
  fi
else
  if [[ "$SKIP_BUILD" == false ]]; then
    if command -v npm >/dev/null 2>&1; then
      if [[ ! -d frontend/node_modules ]]; then
        echo "Installing frontend dependencies..."
        npm --prefix frontend install
      fi
      echo "Building frontend..."
      npm --prefix frontend run build
    elif [[ ! -f frontend/dist/index.html ]]; then
      echo "npm not found and frontend/dist is missing. Install Node.js 18+." >&2
      exit 1
    else
      echo "npm not found; using existing frontend/dist"
    fi
  fi

  if lsof -nP -iTCP:8000 -sTCP:LISTEN >/dev/null 2>&1; then
    pid=$(lsof -nP -iTCP:8000 -sTCP:LISTEN -t | head -1)
    echo "Port 8000 is already in use (PID ${pid}). Stop it first or use ./scripts/stop_all.sh" >&2
    exit 1
  fi

  if [[ "$BACKGROUND" == true ]]; then
    nohup "$PYTHON" -m uvicorn services.web_api.main:app --host 0.0.0.0 --port 8000 \
      >"$ROOT/logs/web.log" 2>"$ROOT/logs/web.err.log" &
    echo $! >"$ROOT/.run/web.pid"
    wait_health
    echo ""
    echo "Production server: http://localhost:8000"
    echo "Stop with: ./scripts/stop_all.sh"
  else
    echo "Open http://localhost:8000"
    echo "Press Ctrl+C to stop."
    exec "$PYTHON" -m uvicorn services.web_api.main:app --host 0.0.0.0 --port 8000
  fi
fi
