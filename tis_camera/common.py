from __future__ import annotations

from dataclasses import dataclass

from .device_info import DeviceSpec
from .modes import CaptureMode


class PlatformNotSupportedError(RuntimeError):
    pass


class BackendNotAvailableError(RuntimeError):
    pass


@dataclass(frozen=True)
class ConnectedDeviceInfo:
    model: str
    serial: str
    vendor: str
    spec: DeviceSpec


@dataclass(frozen=True)
class ModeInfo:
    mode: CaptureMode
    source: str
    pixel_formats: tuple[str, ...]
