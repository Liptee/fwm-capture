#!/usr/bin/env python3
"""Quick camera connectivity check (IC4 on Windows/Linux, Aravis on macOS)."""

from __future__ import annotations

import sys

from tis_camera.backend import get_camera_backend
from tis_camera.common import BackendNotAvailableError, PlatformNotSupportedError


def main() -> int:
    backend = get_camera_backend()
    try:
        camera_lib = backend.init_library()
    except (PlatformNotSupportedError, BackendNotAvailableError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    try:
        devices = backend.list_connected_devices(camera_lib)
        if not devices:
            print("No Imaging Source cameras found.")
            if sys.platform == "darwin":
                print("Check USB connection and Aravis (brew install aravis).")
            else:
                print("Check USB connection and IC4 GenTL USB3 Vision driver.")
            return 1

        print(f"Found {len(devices)} camera(s):")
        for index, device in enumerate(devices, start=1):
            print(f"  {index}. {device.model}  serial={device.serial}")

        connected, modes, limits = backend.probe_device(library=camera_lib)
        print()
        print("Opened successfully:")
        print(f"  Model:  {connected.model}")
        print(f"  Serial: {connected.serial}")
        print(f"  Vendor: {connected.vendor}")
        if limits.get("width"):
            print(
                "  Resolution max: "
                f"{limits['width']['max']} x {limits['height']['max']}"
            )
        if limits.get("fps"):
            print(f"  FPS max: {limits['fps']['max']:g}")
        print(f"  Modes listed: {len(modes)}")
        return 0
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        print(f"Backend: {backend.__file__}", file=sys.stderr)
        print(f"Revision: {backend.BACKEND_REVISION}", file=sys.stderr)
        return 1
    finally:
        backend.shutdown_library(camera_lib)


if __name__ == "__main__":
    raise SystemExit(main())
