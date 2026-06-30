"""Launch scripts/restart_all.ps1 from a packaged .exe or directly via Python."""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path


def _find_project_root() -> Path:
  """Resolve Scan-Capture root from the exe location or this script."""
  bases: list[Path] = []
  if getattr(sys, "frozen", False):
    bases.append(Path(sys.executable).resolve().parent)
  else:
    bases.append(Path(__file__).resolve().parents[1])

  for base in bases:
    for candidate in (base, base.parent):
      script = candidate / "scripts" / "restart_all.ps1"
      if script.is_file():
        return candidate

  raise FileNotFoundError(
    "Could not find scripts/restart_all.ps1. "
    "Place Scan-Capture-Restart.exe in the Scan-Capture project folder."
  )


def main() -> int:
  root = _find_project_root()
  script = root / "scripts" / "restart_all.ps1"
  print(f"Scan-Capture: restarting services ({root})")
  result = subprocess.run(
    [
      "powershell.exe",
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      str(script),
    ],
    cwd=root,
  )
  return int(result.returncode)


if __name__ == "__main__":
  raise SystemExit(main())
