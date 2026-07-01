from __future__ import annotations

import tempfile
from pathlib import Path

import cv2
import numpy as np
import pytest

from tis_camera.video_writer import (
    Mono16VideoWriter,
    pack_mono16_to_bgr,
    unpack_mono16_from_bgr,
    video_frame_to_mono,
)


def _fourcc_to_string(fourcc: int) -> str:
    return "".join(chr((fourcc >> (8 * index)) & 0xFF) for index in range(4))


def test_packed_mono16_roundtrip_ffv1():
    width, height = 512, 128
    original = (np.arange(width, dtype=np.uint16) * 257 + 42).reshape(1, -1).repeat(height, axis=0)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "capture.avi"
        writer = Mono16VideoWriter(path, width, height, 25.0)
        writer.write_frame_array(original)
        result = writer.close()

        assert result.bits_per_pixel == 16
        assert result.codec_fourcc in {"FFV1", "HFYU"}

        cap = cv2.VideoCapture(str(result.path))
        assert cap.isOpened()
        try:
            fourcc = _fourcc_to_string(int(cap.get(cv2.CAP_PROP_FOURCC))).upper()
            assert fourcc in {"FFV1", "HFYU"}
            ret, frame = cap.read()
            assert ret
            restored = video_frame_to_mono(frame)
            assert restored.dtype == np.uint16
            assert np.array_equal(restored, original)
        finally:
            cap.release()


def test_pack_unpack_helpers():
    frame = np.array([[0, 255, 256, 65535]], dtype=np.uint16)
    packed = pack_mono16_to_bgr(frame)
    assert packed[0, 0, 0] == 0
    assert np.array_equal(unpack_mono16_from_bgr(packed), frame)


def test_legacy_mjpeg_stays_8bit_gray():
    legacy = np.full((4, 4, 3), 26, dtype=np.uint8)
    mono = video_frame_to_mono(legacy)
    assert mono.shape == (4, 4)
    assert mono.dtype == np.uint8
    assert int(mono[0, 0]) == 26


def test_extract_mono16_video_to_png_frames():
    width, height = 64, 32
    original = (np.arange(width, dtype=np.uint16) * 257 + 42).reshape(1, -1).repeat(height, axis=0)
    with tempfile.TemporaryDirectory() as tmp:
        avi_path = Path(tmp) / "capture.avi"
        writer = Mono16VideoWriter(avi_path, width, height, 25.0)
        writer.write_frame_array(original)
        video_result = writer.close()
        if video_result.source_data_type != "video":
            pytest.skip("Mono16 AVI writer unavailable in this environment")

        from tis_camera.video_writer import extract_mono16_video_to_png_frames, finalize_mono16_capture_result

        frames_dir = extract_mono16_video_to_png_frames(video_result.path)
        pngs = sorted(frames_dir.glob("*.png"))
        assert len(pngs) == 1
        restored = cv2.imread(str(pngs[0]), cv2.IMREAD_UNCHANGED)
        assert restored.dtype == np.uint16
        assert np.array_equal(restored, original)

        finalized = finalize_mono16_capture_result(video_result, avi_path=avi_path)
        assert finalized.source_data_type == "images"
        assert finalized.path == frames_dir
        assert finalized.pixel_layout == "mono16_png"
