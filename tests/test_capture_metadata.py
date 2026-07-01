from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from tis_camera.build_metadata import (
    CaptureBuildMetadata,
    build_metadata_path_for_video,
    resolve_hsi_build_metadata,
)
from tis_camera.roi import SensorRoi
from tis_camera.video_writer import raw_bytes_to_frame


def test_raw_bytes_to_frame_with_pitch_padding():
    width, height = 4, 2
    pitch = 12
    raw = bytearray()
    for row in range(height):
        raw.extend(np.arange(row * width, row * width + width, dtype=np.uint16).tobytes())
        raw.extend(b"\x00" * (pitch - width * 2))

    frame = raw_bytes_to_frame(bytes(raw), width, height, pitch)
    assert frame.shape == (height, width)
    assert frame[1, 3] == 7


def test_resolve_hsi_build_metadata_uses_spectral_defaults(tmp_path: Path):
    cal = tmp_path / "cal"
    cal.mkdir()
    (cal / "roi.json").write_text(
        json.dumps({"top_left": [0, 100], "bottom_right": [2048, 220]}),
        encoding="utf-8",
    )
    (cal / "wavelengths.json").write_text(
        json.dumps({"values": [400.0, 500.0]}),
        encoding="utf-8",
    )

    meta = resolve_hsi_build_metadata(cal)
    assert meta.frame_orientation == "h"
    assert meta.roi is not None
    assert meta.roi.height == 120
    assert meta.wavelengths_nm == [400.0, 500.0]


def test_capture_build_metadata_roundtrip(tmp_path: Path):
    roi = SensorRoi.from_xywh(10, 20, 100, 50)
    meta = CaptureBuildMetadata(
        roi=roi,
        wavelengths_nm=[400.0, 410.0],
        frame_orientation="v",
    )
    path = tmp_path / "scan_build_params.json"
    meta.write_json(path)

    with path.open(encoding="utf-8") as file:
        data = json.load(file)

    assert data["hyper_device_params"]["roi"]["top_left"] == [10, 20]
    assert data["hyper_device_params"]["roi"]["bottom_right"] == [110, 70]
    assert data["hyper_device_params"]["wavelengths"] == [400.0, 410.0]


def test_build_metadata_path_for_video():
    assert build_metadata_path_for_video(Path("data/scan.avi")).name == "scan_build_params.json"


def test_build_metadata_path_for_frames_dir():
    from tis_camera.build_metadata import build_metadata_path_for_source

    assert build_metadata_path_for_source(Path("data/scan_frames")).name == "scan_build_params.json"
