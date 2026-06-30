from __future__ import annotations

import threading
from dataclasses import dataclass, field

from shared.schemas.camera import CameraProperty, CameraStatus, CaptureModeInfo
from tis_camera.backend import get_camera_backend
from tis_camera.camera_properties import properties_from_limits
from tis_camera.modes import parse_mode


@dataclass
class CameraManager:
    _session: object | None = None
    _lock: threading.RLock = field(default_factory=threading.RLock, repr=False)

    def _backend(self):
        return get_camera_backend()

    def _alive(self) -> bool:
        if self._session is None or not self._session.is_open:
            return False
        return self._session.check_connection()

    def _recover_session_unlocked(self) -> None:
        if self._session is None:
            return
        try:
            self._session.recover_after_capture()
        except Exception:
            pass
        if not self._alive():
            self._disconnect_unlocked()

    @property
    def is_connected(self) -> bool:
        with self._lock:
            return self._alive()

    @property
    def session(self):
        with self._lock:
            if not self._alive():
                raise RuntimeError("Camera is not connected")
            return self._session

    def connect(self, serial: str | None = None) -> CameraStatus:
        with self._lock:
            self._disconnect_unlocked()
            try:
                self._session = self._backend().open_session(serial=serial)
            except Exception:
                self._session = None
                raise
            return self._status_unlocked()

    def disconnect(self) -> None:
        with self._lock:
            self._disconnect_unlocked()

    def _disconnect_unlocked(self) -> None:
        if self._session is None:
            return
        try:
            self._session.close()
        finally:
            self._session = None

    def get_status(self) -> CameraStatus:
        with self._lock:
            return self._status_unlocked()

    def _status_unlocked(self) -> CameraStatus:
        if not self._alive():
            self._disconnect_unlocked()
            return CameraStatus(connected=False)
        device = self._session.connected
        return CameraStatus(
            connected=True,
            model=device.model,
            serial=device.serial,
            vendor=device.vendor,
            usb_speed=device.spec.usb_interface,
        )

    def list_modes(self) -> list[CaptureModeInfo]:
        with self._lock:
            if not self._alive():
                _, modes, _ = self._backend().probe_device()
                return [
                    CaptureModeInfo(
                        id=item.mode.as_string(),
                        width=item.mode.width,
                        height=item.mode.height,
                        fps=item.mode.fps,
                        pixel_formats=list(item.pixel_formats),
                    )
                    for item in modes
                ]

            modes = self._session.enumerate_modes()
            return [
                CaptureModeInfo(
                    id=item.mode.as_string(),
                    width=item.mode.width,
                    height=item.mode.height,
                    fps=item.mode.fps,
                    pixel_formats=list(item.pixel_formats),
                )
                for item in modes
            ]

    def get_properties(self) -> list[CameraProperty]:
        with self._lock:
            if not self._alive():
                _, _, limits = self._backend().probe_device()
                return properties_from_limits(limits)
            return self._session.get_camera_properties()

    def set_properties(self, values: dict[str, float | int | str]) -> list[CameraProperty]:
        with self._lock:
            if not self._alive():
                raise RuntimeError("Camera is not connected")
            return self._session.set_camera_properties(values)

    def resolve_mode(self, mode: str | None):
        with self._lock:
            return self._resolve_mode_unlocked(mode)

    def _resolve_mode_unlocked(self, mode: str | None):
        if mode:
            return parse_mode(mode)
        if self._alive():
            return self._session.max_resolution_mode()
        _, modes, _ = self._backend().probe_device()
        if modes:
            return modes[0].mode
        from tis_camera.device_info import DMM_37UX252_ML
        from tis_camera.modes import CaptureMode

        return CaptureMode(
            width=DMM_37UX252_ML.max_width,
            height=DMM_37UX252_ML.max_height,
            fps=DMM_37UX252_ML.max_fps,
        )
