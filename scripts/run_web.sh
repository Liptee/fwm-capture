#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ "${TERM_PROGRAM:-}" == "WarpTerminal" || "${WARP_IS_LOCAL_SHELL_SESSION:-}" == "1" ]]; then
  echo "Warp Preview cannot request macOS Bluetooth permission for Python and will crash during slider scan."
  echo "Open the standard macOS Terminal.app and run this script there."
  exit 1
fi

if [[ ! -d .venv ]]; then
  echo "Virtual environment not found. Run:"
  echo "  python3.10 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt -r requirements-dev.txt"
  exit 1
fi

if [[ "$(uname -s)" == "Darwin" ]]; then
  python_bin="$(realpath .venv/bin/python)"
  python_version_dir="$(cd "$(dirname "$python_bin")/.." && pwd)"
  python_plist="$python_version_dir/Resources/Python.app/Contents/Info.plist"
  if [[ -f "$python_plist" ]] && ! /usr/libexec/PlistBuddy \
    -c 'Print :NSBluetoothAlwaysUsageDescription' "$python_plist" >/dev/null 2>&1; then
    echo "macOS Bluetooth permission is not configured for Python."
    echo "Run once: ./scripts/setup_macos_bluetooth.sh"
    exit 1
  fi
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

echo "Open http://127.0.0.1:8000"
exec .venv/bin/python -m uvicorn services.web_api.main:app --host 127.0.0.1 --port 8000
