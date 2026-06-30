from __future__ import annotations

from tis_camera.aravis_capture import _pixel_format_string, _snap_timeout_us


def test_pixel_format_string():
    assert _pixel_format_string("mono8") == "Mono8"
    assert _pixel_format_string("16") == "Mono16"


def test_snap_timeout_us_scales_with_exposure():
    short = _snap_timeout_us(30.0, 1000.0)
    long = _snap_timeout_us(30.0, 50000.0)
    assert long > short
