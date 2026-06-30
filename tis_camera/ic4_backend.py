from __future__ import annotations

import ctypes
import queue
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from threading import Event, Lock, Thread
from typing import Callable, Sequence

from .build_metadata import (
    CaptureBuildMetadata,
    build_metadata_path_for_video,
    resolve_hsi_build_metadata,
)
from .common import (
    BackendNotAvailableError,
    ConnectedDeviceInfo,
    ModeInfo,
    PlatformNotSupportedError,
)
from .device_info import DMM_37UX252_ML
from .gentl_env import ensure_gentl_path
from .mode_probe import build_mode_list
from .modes import CaptureMode, static_preset_modes
from .raw_writer import RawCaptureMetadata, utc_now_iso, write_raw_capture
from .binning import SensorBinning
from .roi import SensorRoi
from .scan_settings import ScanCaptureSettings
from .video_writer import Gray8VideoWriter, VideoCaptureResult

SUPPORTED_PLATFORMS = ("win32", "linux", "linux2")
BACKEND_REVISION = "2025-06-23-raw-path"


def ensure_platform_supported() -> None:
    if sys.platform not in SUPPORTED_PLATFORMS:
        raise PlatformNotSupportedError(
            "IC Imaging Control 4 supports Windows and Linux only. "
            "macOS is not supported by the official GenTL driver for USB3 Vision cameras. "
            "Run capture on Windows or Linux with the IC4 GenTL USB3 Vision driver installed."
        )


def import_ic4():
    ensure_platform_supported()
    try:
        import imagingcontrol4 as ic4
    except ImportError as exc:
        raise BackendNotAvailableError(
            "Package 'imagingcontrol4' is not installed. "
            "Install it with: python -m pip install imagingcontrol4"
        ) from exc
    return ic4


_ic4_module: object | None = None
_library_initialized = False
_library_lock = Lock()


def init_library():
    """Initialize IC4 once per process (safe to call repeatedly)."""
    global _ic4_module, _library_initialized
    ensure_gentl_path()
    with _library_lock:
        if _ic4_module is None:
            _ic4_module = import_ic4()
        if not _library_initialized:
            try:
                _ic4_module.Library.init()
            except Exception as exc:
                if "already called" not in str(exc).lower():
                    raise
            _library_initialized = True
        return _ic4_module


def shutdown_library(library=None, ic4=None) -> None:
    """Tear down IC4; intended for process exit or standalone CLI tools."""
    global _ic4_module, _library_initialized
    with _library_lock:
        if not _library_initialized:
            return
        module = library or ic4 or _ic4_module
        if module is not None:
            try:
                module.Library.exit()
            except Exception:
                pass
        _library_initialized = False


def _read_vendor_from_property_map(prop_map, ic4, default: str) -> str:
    try:
        value = prop_map.get_value(ic4.PropId.DEVICE_VENDOR_NAME)
        if value:
            return str(value)
    except Exception:
        pass
    return default


def _prop_increment_mode_name(prop) -> str | None:
    try:
        increment_mode = prop.increment_mode
        return increment_mode.name if hasattr(increment_mode, "name") else str(increment_mode)
    except Exception:
        return None


def _safe_prop_increment(prop):
    if _prop_increment_mode_name(prop) != "INCREMENT":
        return None
    try:
        return prop.increment
    except Exception:
        return None


def _align_integer_property(value: int, prop) -> int:
    if prop is None:
        return value
    if _prop_increment_mode_name(prop) != "INCREMENT":
        return value
    try:
        increment = max(1, int(prop.increment))
        value -= value % increment
    except Exception:
        pass
    return value


def _fps_limits_from_spec() -> dict:
    return {
        "min": 1.0,
        "max": float(DMM_37UX252_ML.max_fps),
        "increment": None,
    }


def _set_frame_rate(prop_map, ic4, fps: float) -> None:
    try:
        prop_map.try_set_value(ic4.PropId.ACQUISITION_FRAME_RATE, float(fps))
    except Exception:
        pass


def list_connected_devices(ic4) -> list[ConnectedDeviceInfo]:
    devices: list[ConnectedDeviceInfo] = []
    for device in ic4.DeviceEnum.devices():
        model = device.model_name or "unknown"
        serial = device.serial or "unknown"
        devices.append(
            ConnectedDeviceInfo(
                model=model,
                serial=serial,
                vendor=DMM_37UX252_ML.vendor,
                spec=DMM_37UX252_ML,
            )
        )
    return devices


def open_device(ic4, serial: str | None = None):
    devices = ic4.DeviceEnum.devices()
    if not devices:
        raise RuntimeError("No Imaging Source cameras found")

    if serial is None:
        return devices[0]

    serial_lower = serial.lower()
    for device in devices:
        if device.serial and device.serial.lower() == serial_lower:
            return device
        if device.model_name and serial_lower in device.model_name.lower():
            return device

    available = ", ".join(
        f"{device.model_name or 'unknown'} [{device.serial or 'no-serial'}]"
        for device in devices
    )
    raise RuntimeError(f"Camera with serial/model '{serial}' not found. Available: {available}")


def _safe_find_float(prop_map, prop_id: str):
    try:
        return prop_map.find_float(prop_id)
    except Exception:
        return None


def _safe_find_integer(prop_map, prop_id: str):
    try:
        return prop_map.find_integer(prop_id)
    except Exception:
        return None


def _safe_find_enumeration(prop_map, prop_id: str):
    try:
        return prop_map.find_enumeration(prop_id)
    except Exception:
        return None


def _safe_integer_limits(prop) -> dict | None:
    if prop is None:
        return None
    try:
        return {
            "min": int(prop.minimum),
            "max": int(prop.maximum),
            "increment": _safe_prop_increment(prop),
        }
    except Exception:
        return None


def _safe_float_limits(prop) -> dict | None:
    if prop is None:
        return None
    try:
        return {
            "min": float(prop.minimum),
            "max": float(prop.maximum),
            "increment": _safe_prop_increment(prop),
        }
    except Exception:
        return None


def _safe_integer_range(prop) -> tuple[int, int] | None:
    if prop is None:
        return None
    try:
        return int(prop.minimum), int(prop.maximum)
    except Exception:
        return None


def _safe_float_range(prop) -> tuple[float, float] | None:
    if prop is None:
        return None
    try:
        return float(prop.minimum), float(prop.maximum)
    except Exception:
        return None


def enumerate_live_modes(prop_map) -> list[ModeInfo]:
    try:
        pixel_formats: list[str] = []
        pixel_format_prop = _safe_find_enumeration(prop_map, "PixelFormat")
        if pixel_format_prop is not None:
            pixel_formats = [entry.name for entry in pixel_format_prop.entries]

        width_prop = _safe_find_integer(prop_map, "Width")
        height_prop = _safe_find_integer(prop_map, "Height")
        width_limits = _safe_integer_limits(width_prop)
        height_limits = _safe_integer_limits(height_prop)

        if width_limits and height_limits:
            return build_mode_list(
                width_min=width_limits["min"],
                width_max=width_limits["max"],
                width_increment=width_limits.get("increment"),
                height_min=height_limits["min"],
                height_max=height_limits["max"],
                height_increment=height_limits.get("increment"),
                fps_min=1.0,
                fps_max=float(DMM_37UX252_ML.max_fps),
                pixel_formats=pixel_formats,
            )
    except Exception:
        pass

    return [
        ModeInfo(
            mode=mode,
            source="preset",
            pixel_formats=tuple(DMM_37UX252_ML.pixel_formats),
        )
        for mode in static_preset_modes()
    ]


def resolve_pixel_format(ic4, pixel_format: str):
    normalized = pixel_format.strip().lower()
    if normalized in {"mono8", "8"}:
        return ic4.PixelFormat.Mono8
    if normalized in {"mono16", "16"}:
        return ic4.PixelFormat.Mono16
    raise ValueError("pixel_format must be 'mono8' or 'mono16'")


def _set_binning(prop_map, ic4, binning: SensorBinning) -> None:
    prop_map.set_value(ic4.PropId.BINNING_HORIZONTAL, int(binning.horizontal))
    prop_map.set_value(ic4.PropId.BINNING_VERTICAL, int(binning.vertical))


def _set_integer_property(prop_map, prop_id, prop_name: str, value: int) -> int:
    """Clamp to the camera's min/max, snap to its increment, set, and read back.

    Returns the value actually applied by the camera (read back when possible),
    so callers see the real ROI instead of a silently-rejected request.
    """
    prop = _safe_find_integer(prop_map, prop_name)
    limits = _safe_integer_limits(prop)
    if limits is not None:
        value = max(limits["min"], min(limits["max"], int(value)))
        increment = limits.get("increment")
        if increment and int(increment) > 1:
            inc = int(increment)
            value -= (value - limits["min"]) % inc

    try:
        prop_map.set_value(prop_id, int(value))
    except Exception:
        pass

    try:
        return int(prop_map.get_value_int(prop_id))
    except Exception:
        return int(value)


def _snap_timeout_ms(fps: float, exposure_us: float, *, min_ms: int = 500) -> int:
    """Wait long enough for exposure + frame period + USB transfer."""
    frame_period_ms = 1000.0 / max(fps, 1.0)
    exposure_ms = max(exposure_us / 1000.0, frame_period_ms)
    return max(min_ms, int(exposure_ms * 2.0 + frame_period_ms * 3.0 + 500))


def _is_snap_timeout(exc: BaseException) -> bool:
    message = str(exc).lower()
    if "timeout" in message:
        return True
    error_code = getattr(exc, "error_code", None)
    if error_code is not None and getattr(error_code, "name", "") == "Timeout":
        return True
    args = getattr(exc, "args", ())
    if args and getattr(args[0], "name", None) == "Timeout":
        return True
    return False


def apply_capture_settings(
    ic4,
    prop_map,
    mode: CaptureMode,
    exposure_us: float,
    pixel_format: str,
    roi: SensorRoi | None = None,
    gain_db: float | None = None,
    binning: SensorBinning | None = None,
) -> SensorRoi:
    prop_map.set_value(ic4.PropId.PIXEL_FORMAT, resolve_pixel_format(ic4, pixel_format))

    active_binning = binning if binning is not None else SensorBinning.default()
    _set_binning(prop_map, ic4, active_binning)

    active_roi = roi or SensorRoi.full_sensor(mode.width, mode.height)
    active_roi = active_roi.align_for_binning(
        active_binning.horizontal,
        active_binning.vertical,
        sensor_width=mode.width,
        sensor_height=mode.height,
    )

    # GenICam expresses Width/Height/OffsetX/OffsetY in *binned* pixels once
    # BinningHorizontal/Vertical are set, so the ROI (kept in full-sensor
    # coordinates) must be divided by the binning factors. Skipping this makes
    # the camera emit frames half as wide as the requested Width, leaving the
    # right half of every row filled with garbage padding.
    bh = max(1, int(active_binning.horizontal))
    bv = max(1, int(active_binning.vertical))
    out_width = max(1, active_roi.width // bh)
    out_height = max(1, active_roi.height // bv)
    out_offset_x = active_roi.offset_x // bh
    out_offset_y = active_roi.offset_y // bv

    try:
        prop_map.set_value(ic4.PropId.OFFSET_AUTO_CENTER, "Off")
    except Exception:
        pass

    # Offset valid range depends on the current Width/Height, so reset offsets
    # to their minimum before resizing, then apply size, then the real offsets.
    # Each value is clamped to the camera's actual min/max and snapped to its
    # increment (which can be larger than the binning factor) — otherwise an
    # out-of-grid OffsetY is silently rejected and "Y doesn't change".
    _set_integer_property(prop_map, ic4.PropId.OFFSET_X, "OffsetX", 0)
    _set_integer_property(prop_map, ic4.PropId.OFFSET_Y, "OffsetY", 0)

    out_width = _set_integer_property(prop_map, ic4.PropId.WIDTH, "Width", out_width)
    out_height = _set_integer_property(prop_map, ic4.PropId.HEIGHT, "Height", out_height)
    out_offset_x = _set_integer_property(prop_map, ic4.PropId.OFFSET_X, "OffsetX", out_offset_x)
    out_offset_y = _set_integer_property(prop_map, ic4.PropId.OFFSET_Y, "OffsetY", out_offset_y)

    output_roi = SensorRoi(
        offset_x=out_offset_x,
        offset_y=out_offset_y,
        width=out_width,
        height=out_height,
    )

    _set_frame_rate(prop_map, ic4, mode.fps)

    prop_map.set_value(ic4.PropId.EXPOSURE_AUTO, "Off")
    prop_map.set_value(ic4.PropId.EXPOSURE_TIME, float(exposure_us))

    if gain_db is not None:
        try:
            prop_map.set_value(ic4.PropId.GAIN_AUTO, "Off")
            prop_map.set_value(ic4.PropId.GAIN, float(gain_db))
        except Exception:
            pass

    return output_roi


def image_buffer_to_bytes(image) -> bytes:
    return ctypes.string_at(image.pointer, image.buffer_size)


def _max_resolution_mode(prop_map) -> CaptureMode:
    width_prop = _safe_find_integer(prop_map, "Width")
    height_prop = _safe_find_integer(prop_map, "Height")
    width_range = _safe_integer_range(width_prop)
    height_range = _safe_integer_range(height_prop)
    if width_range and height_range:
        width = _align_integer_property(width_range[1], width_prop)
        height = _align_integer_property(height_range[1], height_prop)
    else:
        width = DMM_37UX252_ML.max_width
        height = DMM_37UX252_ML.max_height
    return CaptureMode(width=width, height=height, fps=float(DMM_37UX252_ML.max_fps))


def max_resolution_mode(prop_map) -> CaptureMode:
    return _max_resolution_mode(prop_map)


@dataclass
class _QueuedFrame:
    data: bytes
    width: int
    height: int
    pitch: int


def _run_scan_capture(
    ic4,
    grabber,
    prop_map,
    output_path: Path,
    settings: ScanCaptureSettings,
    mode: CaptureMode | None,
    calibration_dir: Path | None,
    stop_event: Event,
    on_frame: Callable[[int], None] | None,
    camera_lock=None,
    on_stage: Callable[[str], None] | None = None,
) -> tuple[VideoCaptureResult, Path]:
    def with_camera_lock(func):
        if camera_lock is None:
            return func()
        with camera_lock:
            return func()

    active_mode = with_camera_lock(lambda: mode or max_resolution_mode(prop_map))
    frame_queue: queue.Queue[_QueuedFrame | None] = queue.Queue(maxsize=32)
    sink = ic4.SnapSink()

    def configure_stream() -> SensorRoi:
        applied_roi = apply_capture_settings(
            ic4,
            prop_map,
            active_mode,
            settings.exposure_us,
            settings.pixel_format,
            roi=settings.roi,
            gain_db=settings.gain_db,
            binning=settings.binning,
        )
        grabber.stream_setup(sink, setup_option=ic4.StreamSetupOption.ACQUISITION_START)
        return applied_roi

    applied_roi = with_camera_lock(configure_stream)
    snap_timeout_ms = _snap_timeout_ms(active_mode.fps, settings.exposure_us)

    source_bits = 16 if settings.pixel_format.strip().lower() in {"mono16", "16"} else 8
    writer = Gray8VideoWriter(
        Path(output_path),
        width=applied_roi.width,
        height=applied_roi.height,
        fps=active_mode.fps,
        source_bits=source_bits,
    )

    started_at = time.monotonic()
    frame_count = 0
    writer_error: list[BaseException] = []

    def writer_worker() -> None:
        nonlocal frame_count
        try:
            while True:
                payload = frame_queue.get()
                try:
                    if payload is None:
                        return
                    writer.write_frame_raw(
                        payload.data,
                        payload.width,
                        payload.height,
                        payload.pitch,
                    )
                    frame_count += 1
                    if on_frame:
                        on_frame(frame_count)
                finally:
                    frame_queue.task_done()
        except BaseException as exc:
            writer_error.append(exc)

    writer_thread = Thread(target=writer_worker, name="video-writer", daemon=True)
    writer_thread.start()

    try:
        while not stop_event.is_set():
            if writer_error:
                raise writer_error[0]
            if settings.max_duration_s is not None and (time.monotonic() - started_at) >= settings.max_duration_s:
                stop_event.set()
                break
            if settings.max_frames is not None and frame_count >= settings.max_frames:
                stop_event.set()
                break

            try:
                image = with_camera_lock(lambda: sink.snap_single(snap_timeout_ms))
            except Exception as exc:
                if stop_event.is_set():
                    break
                if _is_snap_timeout(exc):
                    continue
                raise

            try:
                frame_queue.put(
                    _QueuedFrame(
                        data=image_buffer_to_bytes(image),
                        width=image.image_type.width,
                        height=image.image_type.height,
                        pitch=image.pitch,
                    ),
                    timeout=5.0,
                )
            finally:
                image.release()
    finally:
        stop_event.set()
        try:
            with_camera_lock(lambda: grabber.stream_stop())
        except Exception:
            pass
        frame_queue.put(None)
        writer_thread.join(timeout=120)
        if writer_error:
            raise writer_error[0]

    if on_stage:
        on_stage("processing")
    video_result = writer.close()

    build_meta = resolve_hsi_build_metadata(calibration_dir)
    meta_path = build_metadata_path_for_video(video_result.path)
    build_meta.write_json(
        meta_path,
        capture_settings={
            "exposure_us": settings.exposure_us,
            "pixel_format": settings.pixel_format,
            "gain_db": settings.gain_db,
            "binning": {
                "horizontal": settings.binning.horizontal,
                "vertical": settings.binning.vertical,
            },
            "mode": active_mode.as_string(),
            "video_width": video_result.width,
            "video_height": video_result.height,
            "frame_count": video_result.frame_count,
            "fps": video_result.fps,
            "codec_fourcc": video_result.codec_fourcc,
            "bits_per_pixel": video_result.bits_per_pixel,
            "pixel_layout": video_result.pixel_layout,
        },
    )

    return video_result, meta_path


@dataclass
class Ic4Session:
    ic4: object
    grabber: object
    device_info: object
    connected: ConnectedDeviceInfo | None
    backend_name: str = "ic4"

    def check_connection(self) -> bool:
        if self.grabber is None:
            return False
        try:
            _ = self.grabber.device_property_map
            return True
        except Exception:
            return False

    def enumerate_modes(self) -> list[ModeInfo]:
        return enumerate_live_modes(self.grabber.device_property_map)

    def get_camera_properties(self) -> list:
        from shared.schemas.camera import CameraProperty

        prop_map = self.grabber.device_property_map
        properties: list[CameraProperty] = []

        exposure_prop = _safe_find_float(prop_map, "ExposureTime")
        exposure_limits = _safe_float_limits(exposure_prop)
        if exposure_limits:
            try:
                value = prop_map.get_value_float("ExposureTime")
            except Exception:
                value = float(exposure_limits["min"])
            properties.append(
                CameraProperty(
                    id="ExposureTime",
                    type="float",
                    value=value,
                    min=exposure_limits.get("min"),
                    max=exposure_limits.get("max"),
                    unit="us",
                )
            )

        gain_prop = _safe_find_float(prop_map, "Gain")
        gain_limits = _safe_float_limits(gain_prop)
        if gain_limits:
            try:
                value = prop_map.get_value_float("Gain")
            except Exception:
                value = 0.0
            properties.append(
                CameraProperty(
                    id="Gain",
                    type="float",
                    value=value,
                    min=gain_limits.get("min"),
                    max=gain_limits.get("max"),
                    unit="dB",
                )
            )

        return properties

    def set_camera_properties(self, values: dict[str, float | int | str]) -> list:
        prop_map = self.grabber.device_property_map
        ic4 = self.ic4

        if "ExposureTime" in values:
            prop_map.set_value(ic4.PropId.EXPOSURE_AUTO, "Off")
            prop_map.set_value(ic4.PropId.EXPOSURE_TIME, float(values["ExposureTime"]))
        if "Gain" in values:
            prop_map.set_value(ic4.PropId.GAIN_AUTO, "Off")
            prop_map.set_value(ic4.PropId.GAIN, float(values["Gain"]))

        return self.get_camera_properties()

    def max_resolution_mode(self) -> CaptureMode:
        return _max_resolution_mode(self.grabber.device_property_map)

    def record_scan(
        self,
        output_path: Path,
        settings: ScanCaptureSettings,
        mode: CaptureMode | None = None,
        calibration_dir: Path | None = None,
        stop_event: Event | None = None,
        on_frame: Callable[[int], None] | None = None,
        camera_lock=None,
        on_stage: Callable[[str], None] | None = None,
    ) -> tuple[VideoCaptureResult, Path]:
        stop = stop_event or Event()
        return _run_scan_capture(
            self.ic4,
            self.grabber,
            self.grabber.device_property_map,
            output_path,
            settings,
            mode,
            calibration_dir,
            stop,
            on_frame,
            camera_lock=camera_lock,
            on_stage=on_stage,
        )

    def recover_after_capture(self) -> None:
        if self.grabber is None:
            return
        try:
            self.grabber.stream_stop()
        except Exception:
            pass

    def close(self) -> None:
        grabber = self.grabber
        ic4 = self.ic4
        self.grabber = None
        self.ic4 = None
        self.device_info = None
        self.connected = None  # type: ignore[assignment]
        if grabber is None or ic4 is None:
            return
        try:
            grabber.stream_stop()
        except Exception:
            pass
        try:
            grabber.device_close()
        except Exception:
            pass
        del grabber

    @property
    def is_open(self) -> bool:
        return self.grabber is not None and self.ic4 is not None and self.connected is not None


def open_session(serial: str | None = None) -> Ic4Session:
    ic4 = init_library()
    grabber = ic4.Grabber()
    device_info = open_device(ic4, serial=serial)
    grabber.device_open(device_info)
    connected = ConnectedDeviceInfo(
        model=device_info.model_name or DMM_37UX252_ML.model,
        serial=device_info.serial or "unknown",
        vendor=DMM_37UX252_ML.vendor,
        spec=DMM_37UX252_ML,
    )
    return Ic4Session(ic4=ic4, grabber=grabber, device_info=device_info, connected=connected)


def capture_to_video(
    output_path: Path,
    settings: ScanCaptureSettings,
    mode: CaptureMode | None = None,
    serial: str | None = None,
    calibration_dir: Path | None = None,
    stop_event: Event | None = None,
    on_frame: Callable[[int], None] | None = None,
) -> tuple[VideoCaptureResult, Path]:
    session = open_session(serial=serial)
    try:
        return session.record_scan(
            output_path=output_path,
            settings=settings,
            mode=mode,
            calibration_dir=calibration_dir,
            stop_event=stop_event,
            on_frame=on_frame,
        )
    finally:
        session.close()


def capture_to_raw(
    mode: CaptureMode,
    duration_s: float,
    exposure_us: float,
    output_path,
    pixel_format: str = "mono16",
    serial: str | None = None,
) -> tuple:
    ic4 = init_library()
    grabber = ic4.Grabber()
    sink = ic4.SnapSink()

    try:
        device_info = open_device(ic4, serial=serial)
        grabber.device_open(device_info)
        prop_map = grabber.device_property_map

        apply_capture_settings(ic4, prop_map, mode, exposure_us, pixel_format)
        grabber.stream_setup(sink, setup_option=ic4.StreamSetupOption.ACQUISITION_START)

        frame_count = max(1, int(round(duration_s * mode.fps)))
        timeout_ms = int(duration_s * 1000) + 5000
        images = sink.snap_sequence(frame_count, timeout_ms)

        if not images:
            raise RuntimeError("No frames received from camera")

        frames = [image_buffer_to_bytes(image) for image in images]
        first_image = images[0]
        image_type = first_image.image_type
        frame_size = first_image.buffer_size
        pitch = first_image.pitch
        timestamps = [image.meta_data.device_timestamp_ns for image in images]
        frame_numbers = [image.meta_data.device_frame_number for image in images]
        del images

        bits_per_pixel = 16 if pixel_format.lower() in {"mono16", "16"} else 8
        metadata = RawCaptureMetadata(
            device_model=device_info.model_name or DMM_37UX252_ML.model,
            device_serial=device_info.serial or "unknown",
            mode=mode.as_string(),
            width=image_type.width,
            height=image_type.height,
            fps=mode.fps,
            duration_s=duration_s,
            exposure_us=exposure_us,
            pixel_format=image_type.pixel_format.name,
            bits_per_pixel=bits_per_pixel,
            frame_count=len(frames),
            frame_size_bytes=frame_size,
            pitch_bytes=pitch,
            created_at_utc=utc_now_iso(),
            frame_timestamps_ns=timestamps,
            frame_numbers=frame_numbers,
        )

        return write_raw_capture(Path(output_path), frames, metadata)
    finally:
        try:
            grabber.stream_stop()
        except Exception:
            pass
        try:
            grabber.device_close()
        except Exception:
            pass


def probe_device(
    serial: str | None = None,
    library=None,
    ic4=None,
) -> tuple[ConnectedDeviceInfo, list[ModeInfo], dict]:
    ic4 = library or ic4
    if ic4 is None:
        ic4 = init_library()
    grabber = ic4.Grabber()
    try:
        device_info = open_device(ic4, serial=serial)
        grabber.device_open(device_info)
        prop_map = grabber.device_property_map
        modes = enumerate_live_modes(prop_map)

        width_prop = _safe_find_integer(prop_map, "Width")
        height_prop = _safe_find_integer(prop_map, "Height")
        exposure_prop = _safe_find_float(prop_map, "ExposureTime")
        pixel_format_prop = _safe_find_enumeration(prop_map, "PixelFormat")

        limits = {
            "width": _safe_integer_limits(width_prop),
            "height": _safe_integer_limits(height_prop),
            "fps": _fps_limits_from_spec(),
            "exposure_us": _safe_float_limits(exposure_prop),
            "pixel_formats": []
            if pixel_format_prop is None
            else [entry.name for entry in pixel_format_prop.entries],
        }

        connected = ConnectedDeviceInfo(
            model=device_info.model_name or DMM_37UX252_ML.model,
            serial=device_info.serial or "unknown",
            vendor=_read_vendor_from_property_map(prop_map, ic4, DMM_37UX252_ML.vendor),
            spec=DMM_37UX252_ML,
        )
        return connected, modes, limits
    finally:
        try:
            grabber.device_close()
        except Exception:
            pass
