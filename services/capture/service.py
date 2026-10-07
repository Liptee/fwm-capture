from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from shared.contracts.capture import ICaptureService
from shared.schemas.camera import CameraProperty, CameraStatus, CaptureModeInfo
from shared.schemas.hsi import Binning, Roi
from shared.schemas.recording import RecordingConfig, RecordingStatus

from .manager import CameraManager
from .preview import PreviewController
from .recording import RecordingController


class CaptureService:
    def __init__(
        self,
        recordings_dir: Path,
        calibration_dir: Path,
    ) -> None:
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="capture")
        self._manager = CameraManager()
        self._preview = PreviewController(self._manager)
        self._recording = RecordingController(
            manager=self._manager,
            recordings_dir=recordings_dir,
            calibration_dir=calibration_dir,
        )

    async def _run(self, func, *args, **kwargs):
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._executor, lambda: func(*args, **kwargs))

    async def connect(self, serial: str | None = None) -> CameraStatus:
        if self._recording.is_recording():
            raise RuntimeError("Cannot connect while recording is in progress")
        if self._preview.is_active:
            await self._run(self._preview.stop)
        return await self._run(self._manager.connect, serial)

    async def disconnect(self) -> None:
        await self._run(self._preview.stop)
        if self._recording.is_recording():
            active = self._recording.get_active_status()
            if active:
                await self._run(self._recording.stop, active.recording_id)
        await self._run(self._manager.disconnect)

    async def get_status(self) -> CameraStatus:
        status = await self._run(self._manager.get_status)
        active = self._recording.get_active_status()
        return status.model_copy(
            update={
                "preview_active": self._preview.is_active,
                "recording_active": active is not None and active.status == "recording",
            }
        )

    async def list_modes(self) -> list[CaptureModeInfo]:
        return await self._run(self._manager.list_modes)

    async def get_properties(self) -> list[CameraProperty]:
        return await self._run(self._manager.get_properties)

    async def set_properties(self, values: dict[str, float | int | str]) -> list[CameraProperty]:
        return await self._run(self._manager.set_properties, values)

    async def start_preview(
        self,
        mode: str | None = None,
        pixel_format: str = "mono8",
        max_fps: int | None = None,
        roi: Roi | None = None,
        binning: Binning | None = None,
        exposure_us: float | None = None,
        gain_db: float | None = None,
        statistics_y_start: int | None = None,
        statistics_y_end: int | None = None,
    ) -> None:
        if self._recording.is_recording():
            raise RuntimeError("Cannot start preview during recording")
        from tis_camera.binning import SensorBinning
        from tis_camera.roi import SensorRoi

        sensor_roi = None
        if roi is not None:
            sensor_roi = SensorRoi.from_xywh(roi.x, roi.y, roi.width, roi.height)
        active_binning = binning or Binning()
        sensor_binning = SensorBinning.from_factors(
            active_binning.horizontal,
            active_binning.vertical,
        )
        await self._run(
            lambda: self._preview.start(
                mode,
                pixel_format,
                max_fps,
                jpeg_quality=80,
                roi=sensor_roi,
                binning=sensor_binning,
                exposure_us=exposure_us,
                gain_db=gain_db,
                statistics_rows=(statistics_y_start, statistics_y_end)
                if statistics_y_start is not None and statistics_y_end is not None else None,
            )
        )

    async def stop_preview(self) -> None:
        await self._run(self._preview.stop)

    def get_preview_frame(self) -> tuple[bytes | None, int]:
        return self._preview.get_latest_frame()

    def get_preview_sample(self) -> tuple[bytes | None, int, dict | None]:
        return self._preview.get_latest_sample()

    async def start_recording(self, config: RecordingConfig) -> RecordingStatus:
        if not self._manager.is_connected:
            raise RuntimeError("Camera is not connected")
        if self._preview.is_active:
            await self._run(self._preview.stop)
        return await self._run(self._recording.start, config)

    async def stop_recording(self, recording_id: str) -> RecordingStatus:
        return await self._run(self._recording.stop, recording_id)

    async def get_recording_status(self, recording_id: str) -> RecordingStatus:
        return self._recording.get_status(recording_id)

    async def list_recordings(self) -> list[dict]:
        return await self._run(self._list_recordings)

    def _list_recordings(self) -> list[dict]:
        items = []
        recordings_dir = self._recording._recordings_dir
        if recordings_dir.is_dir():
            frame_dirs = {
                path.name.removesuffix("_frames")
                for path in recordings_dir.glob("*_frames")
                if path.is_dir() and any(path.glob("*.png"))
            }
            for path in sorted(recordings_dir.glob("*.avi")):
                if path.stem in frame_dirs:
                    continue
                meta = path.with_name(f"{path.stem}_build_params.json")
                items.append(
                    {
                        "name": path.stem,
                        "file_path": str(path),
                        "metadata_path": str(meta) if meta.is_file() else None,
                        "source_data_type": "video",
                    }
                )
            for path in sorted(recordings_dir.glob("*_frames")):
                if path.is_dir():
                    stem = path.name.removesuffix("_frames")
                    meta = path.with_name(f"{stem}_build_params.json")
                    items.append(
                        {
                            "name": stem,
                            "file_path": str(path),
                            "metadata_path": str(meta) if meta.is_file() else None,
                            "source_data_type": "images",
                        }
                    )
        return items


# Satisfy Protocol for type checkers
def _assert_protocol(service: CaptureService) -> ICaptureService:
    return service
