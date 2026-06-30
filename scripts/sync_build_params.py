#!/usr/bin/env python3
"""Regenerate {stem}_build_params.json for recordings from calibration profile."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from tis_camera.build_metadata import (  # noqa: E402
    build_metadata_path_for_video,
    resolve_hsi_build_metadata,
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--recordings-dir",
        type=Path,
        default=PROJECT_ROOT / "data" / "recordings",
    )
    parser.add_argument(
        "--calibration-dir",
        type=Path,
        default=PROJECT_ROOT / "data" / "calibration" / "default",
    )
    parser.add_argument(
        "videos",
        nargs="*",
        help="AVI paths; default = all *.avi in recordings-dir",
    )
    args = parser.parse_args(argv)

    videos = [Path(v) for v in args.videos]
    if not videos:
        videos = sorted(args.recordings_dir.glob("*.avi"))

    if not videos:
        print("No AVI files found.", file=sys.stderr)
        return 1

    meta = resolve_hsi_build_metadata(args.calibration_dir)
    for video in videos:
        out = build_metadata_path_for_video(video)
        meta.write_json(out)
        print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
