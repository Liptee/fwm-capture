from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import numpy as np

from .roi import SensorRoi

FrameOrientation = Literal["h", "v"]


@dataclass(frozen=True)
class CaptureBuildMetadata:
    """Parameters for HSBuilder (hs.load_build_metadata format)."""

    roi: SensorRoi | None
    wavelengths_nm: list[float]
    frame_orientation: FrameOrientation = "h"
    flip_wavelengths: bool = False
    rotation_angle: float | None = None
    pitch: float = 0.3
    tangent: float = 0.0
    spectral_sampling_rows: list[float] | None = None
    focus_distance: float | None = None

    def to_build_params_dict(self, *, capture_settings: dict | None = None) -> dict[str, Any]:
        roi_dict = self.roi.to_fw_monitor_roi() if self.roi else None
        payload = {
            "hyper_device_params": {
                "pitch": self.pitch,
                "tangent": self.tangent,
                "focus_distance": self.focus_distance,
                "roi": roi_dict,
                "flip_wavelengths": self.flip_wavelengths,
                "frame_orientation": self.frame_orientation,
                "distortion_coefficients": None,
                "wavelengths": self.wavelengths_nm,
                "rotation_angle": self.rotation_angle,
            },
            "build_uav_params": None,
        }
        if self.spectral_sampling_rows is not None:
            payload["hyper_device_params"]["spectral_sampling_rows"] = list(self.spectral_sampling_rows)
        if capture_settings:
            payload["capture_settings"] = capture_settings
        return payload

    def write_json(self, path: Path, *, capture_settings: dict | None = None) -> Path:
        path = Path(path).expanduser().resolve()
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w", encoding="utf-8") as file:
            json.dump(self.to_build_params_dict(capture_settings=capture_settings), file, indent=4)
        return path


def default_spectral_roi() -> SensorRoi:
    """Build ROI in captured-frame coords.

    With the tight capture ROI the spectrum fills the whole frame, so this
    crops the full strip: 120 bands along Y, spatial X clamps to frame width.
    """
    return SensorRoi.from_xywh(0, 0, 2048, 120)


def default_spectral_wavelengths_nm(
    *,
    start_nm: float = 400.0,
    end_nm: float = 1000.0,
    count: int = 120,
) -> list[float]:
    return [float(value) for value in np.linspace(start_nm, end_nm, count, dtype=int)]


def load_wavelengths_from_calibration(calibration_dir: Path) -> list[float]:
    wavelengths_path = calibration_dir / "wavelengths.json"
    if not wavelengths_path.is_file():
        return []

    with wavelengths_path.open(encoding="utf-8") as file:
        data = json.load(file)

    values = data.get("values", [])
    return [float(value) for value in values]


def load_roi_from_calibration(calibration_dir: Path) -> SensorRoi | None:
    roi_path = calibration_dir / "roi.json"
    if not roi_path.is_file():
        return None

    with roi_path.open(encoding="utf-8") as file:
        data = json.load(file)

    if "top_left" in data and "bottom_right" in data:
        top_left = data["top_left"]
        bottom_right = data["bottom_right"]
        return SensorRoi(
            offset_x=int(top_left[0]),
            offset_y=int(top_left[1]),
            width=int(bottom_right[0]) - int(top_left[0]),
            height=int(bottom_right[1]) - int(top_left[1]),
        )

    if all(key in data for key in ("x", "y", "width", "height")):
        return SensorRoi.from_xywh(
            int(data["x"]),
            int(data["y"]),
            int(data["width"]),
            int(data["height"]),
        )

    return None


def _load_profile_defaults(calibration_dir: Path) -> dict[str, Any]:
    path = calibration_dir / "build_params.json"
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8") as file:
        data = json.load(file)
    return data.get("hyper_device_params", {}) or {}


def resolve_hsi_build_metadata(
    calibration_dir: Path | None,
    *,
    frame_orientation: FrameOrientation | None = None,
) -> CaptureBuildMetadata:
    """
    Build HSBuilder metadata from calibration profile.

    Uses spectral ROI and wavelengths from calibration — not the sensor capture ROI.
    """
    profile: dict[str, Any] = {}
    roi: SensorRoi | None = None
    wavelengths: list[float] = []

    if calibration_dir is not None:
        profile = _load_profile_defaults(calibration_dir)
        roi = load_roi_from_calibration(calibration_dir)
        wavelengths = load_wavelengths_from_calibration(calibration_dir)

    sampling_rows = profile.get("spectral_sampling_rows")
    if sampling_rows is not None:
        # A resampling profile is a single calibration contract. Its band
        # positions, enclosing ROI and wavelengths must be embedded together.
        sampling_rows = list(sampling_rows)
        roi_raw = profile.get("roi")
        if roi_raw is not None:
            roi = SensorRoi(
                offset_x=int(roi_raw["top_left"][0]),
                offset_y=int(roi_raw["top_left"][1]),
                width=int(roi_raw["bottom_right"][0]) - int(roi_raw["top_left"][0]),
                height=int(roi_raw["bottom_right"][1]) - int(roi_raw["top_left"][1]),
            )
        if profile.get("wavelengths") is not None:
            wavelengths = list(profile["wavelengths"])

    if roi is None:
        roi = default_spectral_roi()
    if not wavelengths:
        wavelengths = default_spectral_wavelengths_nm()

    # Calibration profile is authoritative for the spectral geometry; the
    # per-recording request only acts as a fallback when the profile is silent.
    orientation = profile.get("frame_orientation") or frame_orientation or "h"
    if orientation not in ("h", "v"):
        orientation = "h"

    return CaptureBuildMetadata(
        roi=roi,
        wavelengths_nm=wavelengths,
        frame_orientation=orientation,  # type: ignore[arg-type]
        flip_wavelengths=bool(profile.get("flip_wavelengths", False)),
        rotation_angle=profile.get("rotation_angle"),
        pitch=float(profile.get("pitch", 0.3)),
        tangent=float(profile.get("tangent", 0.0)),
        spectral_sampling_rows=sampling_rows,
        focus_distance=profile.get("focus_distance"),
    )


def build_metadata_path_for_source(
    source_path: Path,
    *,
    recording_stem: str | None = None,
) -> Path:
    source_path = Path(source_path)
    parent = source_path.parent
    if recording_stem:
        stem = recording_stem
    elif source_path.name.endswith("_frames"):
        stem = source_path.name.removesuffix("_frames")
    elif source_path.suffix.lower() in {".avi", ".mp4"}:
        stem = source_path.stem
    else:
        stem = source_path.stem
    return parent / f"{stem}_build_params.json"


def build_metadata_path_for_video(video_path: Path) -> Path:
    return build_metadata_path_for_source(video_path)
