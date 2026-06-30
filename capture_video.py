#!/usr/bin/env python3
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from tis_camera.device_info import DMM_37UX252_ML
from tis_camera.ic4_backend import (
    BackendNotAvailableError,
    PlatformNotSupportedError,
    ScanCaptureSettings,
    capture_to_video,
)
from tis_camera.binning import SensorBinning
from tis_camera.modes import parse_mode
from tis_camera.roi import SensorRoi


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Scanning hyperspectral capture: Mono16 video + fw-monitor build_params.json "
            f"from {DMM_37UX252_ML.model}."
        )
    )
    parser.add_argument(
        "--output",
        required=True,
        help="Output video path (.avi). Metadata → {stem}_build_params.json",
    )
    parser.add_argument("--exposure", type=float, required=True, help="Exposure time in microseconds")
    parser.add_argument("--gain", type=float, default=None, help="Gain in dB (manual mode)")
    parser.add_argument(
        "--mode",
        default=None,
        help="Sensor resolution WIDTHxHEIGHT@FPS; default = maximum from device",
    )
    parser.add_argument("--roi-x", type=int, default=None)
    parser.add_argument("--roi-y", type=int, default=None)
    parser.add_argument("--roi-width", type=int, default=None)
    parser.add_argument("--roi-height", type=int, default=None)
    parser.add_argument(
        "--binning",
        type=int,
        default=1,
        choices=[1, 2],
        help="Sensor binning factor for horizontal and vertical (default: 1 → no binning)",
    )
    parser.add_argument("--duration", type=float, default=None, help="Auto-stop after N seconds")
    parser.add_argument("--max-frames", type=int, default=None, help="Auto-stop after N frames")
    parser.add_argument(
        "--calibration-dir",
        default="data/calibration/default",
        help="Calibration directory for wavelengths in build_params.json",
    )
    parser.add_argument("--serial", default=None, help="Camera serial or model substring")
    parser.add_argument(
        "--frame-orientation",
        choices=["h", "v"],
        default="h",
        help="Spectral slit orientation for HSBuilder (default: h, same as example.avi)",
    )
    return parser


def _parse_roi(args: argparse.Namespace) -> SensorRoi | None:
    fields = (args.roi_x, args.roi_y, args.roi_width, args.roi_height)
    if all(value is None for value in fields):
        return None
    if any(value is None for value in fields):
        print("ROI requires all of --roi-x, --roi-y, --roi-width, --roi-height", file=sys.stderr)
        raise SystemExit(2)
    return SensorRoi.from_xywh(args.roi_x, args.roi_y, args.roi_width, args.roi_height)


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    if args.exposure <= 0:
        print("exposure must be positive", file=sys.stderr)
        return 2

    mode = None
    if args.mode:
        try:
            mode = parse_mode(args.mode)
        except ValueError as exc:
            print(exc, file=sys.stderr)
            return 2

    try:
        roi = _parse_roi(args)
    except SystemExit as exc:
        return int(exc.code)

    settings = ScanCaptureSettings(
        exposure_us=args.exposure,
        gain_db=args.gain,
        binning=SensorBinning.from_factors(args.binning, args.binning),
        roi=roi,
        max_duration_s=args.duration,
        max_frames=args.max_frames,
        frame_orientation=args.frame_orientation,
    )

    try:
        video_result, meta_path = capture_to_video(
            output_path=Path(args.output),
            settings=settings,
            mode=mode,
            serial=args.serial,
            calibration_dir=Path(args.calibration_dir),
        )
    except PlatformNotSupportedError as exc:
        print(exc, file=sys.stderr)
        return 3
    except BackendNotAvailableError as exc:
        print(exc, file=sys.stderr)
        return 3
    except Exception as exc:
        print(f"Capture failed: {exc}", file=sys.stderr)
        return 1

    print(f"Saved capture: {video_result.path} ({video_result.source_data_type})")
    print(f"Frames: {video_result.frame_count}, size: {video_result.width}x{video_result.height}")
    print(f"Saved build metadata: {meta_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
