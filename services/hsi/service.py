from __future__ import annotations

import copy
import json
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock, Thread
from typing import Callable

from services.hsi.builder import ROI, build_cube, load_build_metadata, preprocess_frame
from services.hsi.formats import save_cube
from shared.schemas.hsi import BuildJobStatus, BuildParams, HsiInfo
from tis_camera.build_metadata import build_metadata_path_for_source


DARK_CURRENT_WORKSPACE_BYTES = 16 * 1024 * 1024


def _override_build_roi_y(build_params, y_start: int | None, y_end: int | None) -> None:
    """Override the build ROI's Y range in captured-frame coordinates.

    The build ROI crops each (already oriented) frame to the spectral strip;
    its Y axis = the captured frame's rows. X (spatial width) is preserved from
    the calibration ROI, or spans the full width when none is set.
    """
    if y_start is None and y_end is None:
        return

    hd = build_params.hyper_device_params
    roi = getattr(hd, "roi", None)

    if roi is not None and roi.top_left and roi.bottom_right:
        x0, cur_y0 = int(roi.top_left[0]), int(roi.top_left[1])
        x1, cur_y1 = int(roi.bottom_right[0]), int(roi.bottom_right[1])
    else:
        x0, x1 = 0, 100000  # slices clamp to the actual frame width
        cur_y0, cur_y1 = 0, 0

    new_y0 = int(y_start) if y_start is not None else cur_y0
    new_y1 = int(y_end) if y_end is not None else cur_y1
    if new_y1 <= new_y0:
        raise ValueError(
            f"Build ROI Y range is empty: start={new_y0}, end={new_y1} "
            "(end must be greater than start)."
        )

    hd.roi = ROI(top_left=(x0, new_y0), bottom_right=(x1, new_y1))


def _build_cube(source_path: Path, source_data_type: str, build_params):
    return build_cube(source_path, source_data_type, build_params)


def _subtract_dark_profile(data, dark_mean) -> None:
    """Correct the owned cube in place with one bounded float32 workspace."""
    import numpy as np

    if not data.flags.c_contiguous or not data.flags.writeable:
        raise ValueError("Куб для коррекции тёмного тока должен быть непрерывным и доступным для записи")
    values_per_line = int(data.shape[1]) * int(data.shape[2])
    capacity = DARK_CURRENT_WORKSPACE_BYTES // np.dtype(np.float32).itemsize
    columns_per_chunk = min(values_per_line, max(1, capacity))
    lines_per_chunk = min(data.shape[0], max(1, capacity // columns_per_chunk))
    work = np.empty((lines_per_chunk, columns_per_chunk), dtype=np.float32)
    pixels = data.reshape(data.shape[0], values_per_line)
    dark = dark_mean.reshape(values_per_line)
    maximum = np.iinfo(data.dtype).max if np.issubdtype(data.dtype, np.integer) else None
    # Usually each chunk covers full scan lines. A detector strip larger than
    # the budget is also split along its flattened spatial/spectral axis.
    for column in range(0, values_per_line, columns_per_chunk):
        end_column = min(column + columns_per_chunk, values_per_line)
        for line in range(0, data.shape[0], lines_per_chunk):
            end_line = min(line + lines_per_chunk, data.shape[0])
            chunk = work[:end_line-line, :end_column-column]
            np.subtract(pixels[line:end_line, column:end_column], dark[None, column:end_column],
                        out=chunk, dtype=np.float32)
            if maximum is not None:
                np.clip(chunk, 0, maximum, out=chunk)
            pixels[line:end_line, column:end_column] = chunk


def _apply_dark_current(hsi, dark_path: Path, build_params) -> None:
    """Subtract the mean dark-current frame from every line of the cube.

    The dark RAW/video is run through the exact same build pipeline (orientation,
    ROI, rotation, spectral resampling), so its per-line shape matches the main cube. The mean over
    all dark lines yields a (samples, bands) frame subtracted from each line.
    """
    import numpy as np

    source_data_type = _detect_source_data_type(dark_path)
    dark_params = copy.deepcopy(build_params)
    # Scan times belong to the signal recording, never to a separate dark file.
    dark_params.capture_settings.pop("motion_interval_ns", None)
    dark_params.capture_settings.pop("zifon_scan", None)
    dark_params.capture_settings.pop("frame_count", None)
    dark_metadata_path = build_metadata_path_for_source(dark_path)
    if dark_metadata_path.is_file():
        dark_metadata = load_build_metadata(dark_metadata_path)
        scan_bits = build_params.capture_settings.get("bits_per_pixel")
        dark_bits = dark_metadata.capture_settings.get("bits_per_pixel")
        if scan_bits is not None and dark_bits is not None and scan_bits != dark_bits:
            raise ValueError("Глубина сигнала тёмного кадра отличается от записи. Снимите тёмный ток с той же глубиной сигнала.")
        # Decode the dark file in its own storage layout. Cropping and spectral
        # resampling still use the scan's calibrated detector mapping.
        dark_params.capture_settings = dark_metadata.capture_settings
    dark_hsi = _build_cube(dark_path, source_data_type, dark_params)

    if dark_hsi.data is None or dark_hsi.data.shape[0] == 0:
        raise ValueError(f"Dark-current source produced no frames: {dark_path}")
    if (source_data_type == "raw" or dark_path.suffix.lower() == ".mkv") and dark_hsi.data.dtype != hsi.data.dtype:
        raise ValueError("Глубина сигнала тёмного кадра отличается от записи. Снимите тёмный ток с той же глубиной сигнала.")

    dark_mean = dark_hsi.data.astype(np.float32).mean(axis=0)

    if dark_mean.shape != hsi.data.shape[1:]:
        raise ValueError(
            "Dark-current frame shape "
            f"{dark_mean.shape} does not match cube line shape "
            f"{hsi.data.shape[1:]}. Use a dark source with the same resolution "
            "and build parameters as the scan."
        )

    data = hsi.data
    corrected = data.astype(np.float32) - dark_mean[None, :, :]
    if np.issubdtype(data.dtype, np.integer):
        info = np.iinfo(data.dtype)
        corrected = np.clip(corrected, 0, info.max)
    hsi.data = corrected.astype(data.dtype)


def _detect_source_data_type(source_path: Path) -> str:
    if source_path.is_dir():
        return "images"
    if source_path.suffix.lower() in {".avi", ".mp4", ".mkv"}:
        return "video"
    if source_path.suffix.lower() == ".raw":
        return "raw"
    raise ValueError(f"Unsupported HSI source path: {source_path}")


def _resolve_build_metadata(source_path: Path, explicit: Path | None) -> Path:
    if explicit and explicit.is_file():
        return explicit
    candidate = build_metadata_path_for_source(source_path)
    if candidate.is_file():
        return candidate
    raise FileNotFoundError(
        f"Build metadata not found for {source_path}. "
        f"Expected {candidate}"
    )


def _hsi_info_from_cube(
    hsi,
    *,
    hsi_id: str,
    hsi_path: Path,
    output_format: str,
    hdr_path: Path | None = None,
) -> HsiInfo:
    wavelengths = list(hsi.wavelengths or [])
    return HsiInfo(
        hsi_id=hsi_id,
        hsi_path=str(hsi_path),
        hdr_path=str(hdr_path) if hdr_path else None,
        output_format=output_format,
        bands=int(hsi.data.shape[2]) if hsi.data is not None else 0,
        width=int(hsi.data.shape[1]) if hsi.data is not None else 0,
        height=int(hsi.data.shape[0]) if hsi.data is not None else 0,
        wavelengths_nm=[float(value) for value in wavelengths],
    )


def _save_hsi_cube(hsi, output_path: Path, output_format: str) -> HsiInfo:
    output_format = output_format.lower()
    if output_format == "envi":
        base = output_path.with_suffix("") if output_path.suffix else output_path
        path = base.with_suffix(".dat")
    elif output_format == "tiff":
        path = output_path if output_path.suffix.lower() in {".tiff", ".tif"} else output_path.with_suffix(".tiff")
    else:
        raise ValueError(f"Unsupported HSI output format: {output_format}")
    data_path, hdr_path = save_cube(path, hsi)
    return _hsi_info_from_cube(
        hsi, hsi_id=data_path.stem, hsi_path=data_path,
        output_format=output_format, hdr_path=hdr_path,
    )


class HSIBuilderAdapter:
    def __init__(self, calibration_dir: Path | None = None, dark_current_dir: Path | None = None) -> None:
        self.calibration_dir = calibration_dir
        self.dark_current_dir = dark_current_dir

    def build(
        self,
        params: BuildParams,
        output_path: Path,
        on_progress: Callable[[float, str], None] | None = None,
    ) -> HsiInfo:
        source_path = Path(params.source_path)
        metadata_path = _resolve_build_metadata(
            source_path,
            Path(params.metadata_path) if params.metadata_path else None,
        )
        source_data_type = params.data_source or _detect_source_data_type(source_path)
        build_params = load_build_metadata(metadata_path)
        if params.calibration_profile not in {"default", "recorded"}:
            from services.calibration.geometry import profile_path, read_profile, validate_recorded_geometry

            if self.calibration_dir is None:
                raise ValueError("Каталог калибровок недоступен")
            selected_dir = profile_path(self.calibration_dir, params.calibration_profile)
            profile = read_profile(selected_dir)
            if profile is None:
                raise ValueError("Этот профиль не содержит рассчитанную спектральную сетку")
            validate_recorded_geometry(profile, build_params.capture_settings)
            if build_params.hyper_device_params.frame_orientation != "h":
                raise ValueError("Калибровка по строкам Y требует горизонтальной ориентации записи")
            selected = load_build_metadata(selected_dir / "build_params.json")
            selected.capture_settings = build_params.capture_settings
            selected.metadata = {
                **build_params.metadata,
                "hyper_device_params": selected.metadata["hyper_device_params"],
                "calibration_profile": profile["name"],
            }
            build_params = selected
            if params.roi_y_start is not None or params.roi_y_end is not None:
                raise ValueError("Сохранённая калибровка задаёт Y и сетку целиком. Уберите ручное переопределение Y.")
        elif params.calibration_profile != "recorded":
            if getattr(build_params.hyper_device_params, "spectral_sampling_rows", None) is not None:
                if params.roi_y_start is not None or params.roi_y_end is not None:
                    raise ValueError("Запись содержит спектральную сетку. Выберите «Из записи» или сохранённый профиль.")
            _override_build_roi_y(build_params, params.roi_y_start, params.roi_y_end)

        if on_progress:
            on_progress(0.05, "loading source")

        if on_progress:
            on_progress(0.1, "building HSI")

        hsi = _build_cube(source_path, source_data_type, build_params)

        if params.dark_current_profile is not None:
            from services.dark_current.store import DarkCurrentStore

            if self.dark_current_dir is None:
                raise ValueError("Каталог профилей тёмного тока недоступен")
            if on_progress:
                on_progress(0.8, "subtracting dark current")
            native_mean, diagnostics = DarkCurrentStore(self.dark_current_dir).lookup(
                params.dark_current_profile, build_params.capture_settings)
            dark_mean = preprocess_frame(native_mean, build_params.hyper_device_params)
            if dark_mean.shape != hsi.data.shape[1:]:
                raise ValueError("Геометрия среднего тёмного кадра отличается от строки куба")
            _subtract_dark_profile(hsi.data, dark_mean)
            hsi.metadata["dark_current"] = diagnostics

        dark_path = Path(params.dark_current_path) if params.dark_current_path else None
        if dark_path is not None:
            if not dark_path.is_file():
                raise FileNotFoundError(f"Dark-current source not found: {dark_path}")
            if params.calibration_profile not in {"default", "recorded"}:
                dark_metadata = load_build_metadata(_resolve_build_metadata(dark_path, None))
                validate_recorded_geometry(profile, dark_metadata.capture_settings)
            if on_progress:
                on_progress(0.8, "subtracting dark current")
            _apply_dark_current(hsi, dark_path, build_params)

        if on_progress:
            on_progress(0.9, "saving HSI")

        output_format = params.output_format or "tiff"
        return _save_hsi_cube(hsi, output_path, output_format)


class MockHSIBuilderAdapter(HSIBuilderAdapter):
    def build(
        self,
        params: BuildParams,
        output_path: Path,
        on_progress: Callable[[float, str], None] | None = None,
    ) -> HsiInfo:
        import time

        for step in range(11):
            if on_progress:
                on_progress(step / 10, f"mock step {step}")
            time.sleep(0.05)

        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_format = params.output_format or "tiff"
        if output_format == "envi":
            base = output_path.with_suffix("") if output_path.suffix else output_path
            dat_path = base.with_suffix(".dat")
            hdr_path = base.with_suffix(".hdr")
            dat_path.write_bytes(b"mock-envi-data")
            hdr_path.write_text(
                "ENVI\nsamples = 1\nlines = 1\nbands = 1\ninterleave = bsq\ndata type = 4\n",
                encoding="utf-8",
            )
            return HsiInfo(
                hsi_id=base.name,
                hsi_path=str(dat_path),
                hdr_path=str(hdr_path),
                output_format="envi",
                bands=0,
                width=0,
                height=0,
                wavelengths_nm=params.wavelengths_nm or [],
            )

        tiff_path = output_path if output_path.suffix.lower() in {".tiff", ".tif"} else output_path.with_suffix(".tiff")
        tiff_path.write_text("mock-hsi", encoding="utf-8")
        return HsiInfo(
            hsi_id=tiff_path.stem,
            hsi_path=str(tiff_path),
            output_format="tiff",
            bands=0,
            width=0,
            height=0,
            wavelengths_nm=params.wavelengths_nm or [],
        )


@dataclass
class _BuildJob:
    job_id: str
    params: BuildParams
    status: str = "queued"
    progress: float = 0.0
    stage: str | None = None
    message: str | None = None
    error: str | None = None
    result: HsiInfo | None = None
    thread: Thread | None = None
    output_dir: Path | None = None


@dataclass
class HsiBuildService:
    hsi_dir: Path
    jobs_dir: Path
    backend: str = "native"
    calibration_dir: Path | None = None
    dark_current_dir: Path | None = None
    _jobs: dict[str, _BuildJob] = field(default_factory=dict)
    _lock: Lock = field(default_factory=Lock, repr=False)

    def _adapter(self) -> HSIBuilderAdapter:
        if self.backend in {"mock"}:
            return MockHSIBuilderAdapter()
        return HSIBuilderAdapter(self.calibration_dir, self.dark_current_dir)

    def has_active_jobs(self) -> bool:
        with self._lock:
            return any(job.status in {"queued", "running"} for job in self._jobs.values())

    def wait_for_jobs(self) -> None:
        with self._lock:
            threads = [job.thread for job in self._jobs.values() if job.thread is not None]
        for thread in threads:
            thread.join()

    def start_build(self, params: BuildParams) -> str:
        job_id = f"build_{uuid.uuid4().hex[:12]}"
        job = _BuildJob(job_id=job_id, params=params)
        job.thread = Thread(target=self._run_build, args=(job,), daemon=True)
        with self._lock:
            job.output_dir = self.hsi_dir
            self._jobs[job_id] = job
        self._persist_job(job)
        job.thread.start()
        return job_id

    def get_job_status(self, job_id: str) -> BuildJobStatus:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                job = self._load_job(job_id)
        return BuildJobStatus(
            job_id=job.job_id,
            status=job.status,
            progress=job.progress,
            stage=job.stage,
            message=job.message,
            error=job.error,
        )

    def get_job_result(self, job_id: str) -> HsiInfo:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                job = self._load_job(job_id)
        if job.result is None:
            raise RuntimeError("Build result is not ready")
        return job.result

    def list_calibration_profiles(self, calibration_dir: Path) -> list[dict]:
        from services.calibration.profiles import list_profiles

        return list_profiles(calibration_dir)

    def _run_build(self, job: _BuildJob) -> None:
        source = Path(job.params.source_path)
        source_name = source.name.removesuffix("_frames") if source.name.endswith("_frames") else source.stem
        output_name = job.params.output_name or source_name
        output_format = job.params.output_format or "tiff"
        output_dir = job.output_dir or self.hsi_dir
        if output_format == "envi":
            output_path = output_dir / output_name
        else:
            output_path = output_dir / f"{output_name}.tiff"

        def on_progress(progress: float, message: str) -> None:
            with self._lock:
                job.progress = progress
                job.stage = "building"
                job.message = message
                job.status = "running"
            self._persist_job(job)

        try:
            with self._lock:
                job.status = "running"
            result = self._adapter().build(job.params, output_path, on_progress=on_progress)
            with self._lock:
                job.status = "completed"
                job.progress = 1.0
                job.result = result
        except Exception as exc:
            with self._lock:
                job.status = "failed"
                job.error = str(exc)
        self._persist_job(job)

    def _persist_job(self, job: _BuildJob) -> None:
        self.jobs_dir.mkdir(parents=True, exist_ok=True)
        payload = {
            "job_id": job.job_id,
            "status": job.status,
            "progress": job.progress,
            "stage": job.stage,
            "message": job.message,
            "error": job.error,
            "output_dir": str(job.output_dir) if job.output_dir else None,
            "params": job.params.model_dump(),
            "result": job.result.model_dump() if job.result else None,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        path = self.jobs_dir / f"{job.job_id}.json"
        with path.open("w", encoding="utf-8") as file:
            json.dump(payload, file, indent=2)

    def _load_job(self, job_id: str) -> _BuildJob:
        path = self.jobs_dir / f"{job_id}.json"
        if not path.is_file():
            raise KeyError(job_id)
        with path.open(encoding="utf-8") as file:
            data = json.load(file)
        params = BuildParams.model_validate(data["params"])
        job = _BuildJob(job_id=job_id, params=params, status=data.get("status", "unknown"))
        job.output_dir = Path(data["output_dir"]) if data.get("output_dir") else None
        job.progress = float(data.get("progress", 0))
        job.stage = data.get("stage")
        job.message = data.get("message")
        job.error = data.get("error")
        if data.get("result"):
            job.result = HsiInfo.model_validate(data["result"])
        return job
