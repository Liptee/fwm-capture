#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ ! -d .venv ]]; then
  echo "Virtual environment not found. Run:"
  echo "  python3.10 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt -r requirements-dev.txt"
  exit 1
fi

if [[ ! -f frontend/dist/index.html ]]; then
  echo "Building frontend..."
  export PATH="/opt/homebrew/bin:/usr/local/bin:${PATH}"
  npm --prefix frontend install
  npm --prefix frontend run build
fi

if lsof -nP -iTCP:8000 -sTCP:LISTEN >/dev/null 2>&1; then
  pid=$(lsof -nP -iTCP:8000 -sTCP:LISTEN -t | head -1)
  echo "Port 8000 is already in use (PID ${pid})."
  echo "Open http://localhost:8000 or stop it with: kill ${pid}"
  exit 1
fi

echo "Open http://localhost:8000"
exec .venv/bin/python -m uvicorn services.web_api.main:app --host 0.0.0.0 --port 8000
