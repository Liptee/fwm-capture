from __future__ import annotations

import os
import sys
from pathlib import Path

_WINDOWS_GENTL_DIR = Path(
    r"C:\Program Files\The Imaging Source Europe GmbH\IC4 GenTL Driver for USB3Vision Devices 1.6\bin"
)


def ensure_gentl_path() -> str | None:
    """Set GENICAM_GENTL64_PATH when the IC4 driver is installed but env is missing."""
    env_name = "GENICAM_GENTL64_PATH" if sys.maxsize > 2**32 else "GENICAM_GENTL32_PATH"
    current = os.environ.get(env_name)
    if current:
        return current

    candidates: list[Path] = []
    if sys.platform == "win32" and _WINDOWS_GENTL_DIR.is_dir():
        candidates.append(_WINDOWS_GENTL_DIR)

    for candidate in candidates:
        if any(candidate.glob("*.cti")):
            os.environ[env_name] = str(candidate)
            return str(candidate)

    return None
