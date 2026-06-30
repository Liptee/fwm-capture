from __future__ import annotations

from .device_info import DMM_37UX252_ML
from .common import ModeInfo
from .modes import CaptureMode, static_preset_modes


def _align_to_increment(value: int, minimum: int, increment: int | None) -> int:
    if not increment or int(increment) <= 1:
        return value
    inc = int(increment)
    value = max(minimum, value)
    return value - (value - minimum) % inc


def build_mode_list(
    *,
    width_min: int,
    width_max: int,
    width_increment: int | None,
    height_min: int,
    height_max: int,
    height_increment: int | None,
    fps_min: float,
    fps_max: float,
    pixel_formats: list[str],
) -> list[ModeInfo]:
    width_values = {width_max, width_max // 2, 1280, 1024, 800, 640}
    height_values = {height_max, height_max // 2, 1024, 768, 600, 480}
    fps_values = {
        fps_max,
        min(60.0, fps_max),
        min(30.0, fps_max),
        min(15.0, fps_max),
    }

    modes: list[ModeInfo] = []
    seen: set[str] = set()
    for width in sorted(width_values):
        width = _align_to_increment(
            max(width_min, min(width_max, width)),
            width_min,
            width_increment,
        )
        for height in sorted(height_values):
            height = _align_to_increment(
                max(height_min, min(height_max, height)),
                height_min,
                height_increment,
            )
            for fps in sorted(fps_values, reverse=True):
                fps = max(fps_min, min(fps_max, fps))
                mode = CaptureMode(width=width, height=height, fps=fps)
                key = mode.as_string()
                if key in seen:
                    continue
                seen.add(key)
                modes.append(
                    ModeInfo(
                        mode=mode,
                        source="device-range",
                        pixel_formats=tuple(pixel_formats or DMM_37UX252_ML.pixel_formats),
                    )
                )

    if modes:
        return modes

    return [
        ModeInfo(
            mode=mode,
            source="preset",
            pixel_formats=tuple(DMM_37UX252_ML.pixel_formats),
        )
        for mode in static_preset_modes()
    ]
