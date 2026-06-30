from __future__ import annotations

import tempfile
from pathlib import Path

import cv2
import numpy as np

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
