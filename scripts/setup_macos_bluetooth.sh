#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "This setup is only required on macOS."
  exit 0
fi

if [[ ! -x .venv/bin/python ]]; then
  echo "Virtual environment not found: .venv/bin/python"
  exit 1
fi

python_bin="$(realpath .venv/bin/python)"
python_version_dir="$(cd "$(dirname "$python_bin")/.." && pwd)"
python_app="$python_version_dir/Resources/Python.app"
python_plist="$python_app/Contents/Info.plist"
python_plist_backup="$python_plist.before-hsi-bluetooth"

if [[ ! -f "$python_plist" ]]; then
  echo "Python.app Info.plist not found: $python_plist"
  exit 1
fi

if [[ ! -f "$python_plist_backup" ]]; then
  cp "$python_plist" "$python_plist_backup"
fi

description="HSI Capture uses Bluetooth to find and control the YC Onion camera slider."
if /usr/libexec/PlistBuddy -c 'Print :NSBluetoothAlwaysUsageDescription' "$python_plist" >/dev/null 2>&1; then
  /usr/libexec/PlistBuddy \
    -c "Set :NSBluetoothAlwaysUsageDescription $description" \
    "$python_plist"
else
  /usr/libexec/PlistBuddy \
    -c "Add :NSBluetoothAlwaysUsageDescription string $description" \
    "$python_plist"
fi

codesign --force --deep --sign - "$python_app"

echo "Bluetooth usage description installed for: $python_app"
echo "On the next slider scan, allow Bluetooth access when macOS asks."
