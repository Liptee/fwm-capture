from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock, Thread
from typing import Callable

from services.hsi.fw_monitor_hs import HsiLibraryNotAvailableError, require_hs_library
from shared.schemas.hsi import BuildJobStatus, BuildParams, HsiInfo
from tis_camera.build_metadata import build_metadata_path_for_source


def _override_build_roi_y(build_params, y_start: int | None, y_end: int | None) -> None:
    """Override the build ROI's Y range in captured-frame coordinates.

    The build ROI crops each (already oriented) frame to the spectral strip;
    its Y axis = the captured frame's rows. X (spatial width) is preserved from
    the calibration ROI, or spans the full width when none is set.
    """
    if y_start is None and y_end is None:
        return

    from hs.build_hsi.builder_params import ROI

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
    """Run HSBuilder and return the assembled HSImage."""
    from hs.build_hsi.hsi_builder import HSBuilder

    builder = HSBuilder(
        path_to_hs_source=str(source_path),
        source_data_type=source_data_type,
        build_params=build_params,
    )
    builder.build_hsi()
    return builder.get_hsi()


def _apply_dark_current(hsi, dark_path: Path, build_params) -> None:
    """Subtract the mean dark-current frame from every line of the cube.

    The dark video is run through the exact same build pipeline (orientation,
    ROI, rotation), so its per-line shape matches the main cube. The mean over
    all dark lines yields a (samples, bands) frame subtracted from each line.
    """
    import numpy as np

    source_data_type = _detect_source_data_type(dark_path)
    dark_hsi = _build_cube(dark_path, source_data_type, build_params)

    if dark_hsi.data is None or dark_hsi.data.shape[0] == 0:
        raise ValueError(f"Dark-current video produced no frames: {dark_path}")

    dark_mean = dark_hsi.data.astype(np.float32).mean(axis=0)

    if dark_mean.shape != hsi.data.shape[1:]:
        raise ValueError(
            "Dark-current frame shape "
            f"{dark_mean.shape} does not match cube line shape "
            f"{hsi.data.shape[1:]}. Use a dark video with the same resolution "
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
    if source_path.suffix.lower() in {".avi", ".mp4"}:
        return "video"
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


def _patch_envi_hdr_data_file(hdr_path: Path, data_filename: str) -> None:
    lines = hdr_path.read_text(encoding="utf-8").splitlines()
    updated: list[str] = []
    found = False
    for line in lines:
        if line.lower().startswith("data file"):
            updated.append(f"data file = {data_filename}")
            found = True
        else:
            updated.append(line)
    if not found:
        updated.insert(1, f"data file = {data_filename}")
    hdr_path.write_text("\n".join(updated) + "\n", encoding="utf-8")


def _augment_envi_hdr_wavelengths(hdr_path: Path, wavelengths: list) -> None:
    text = hdr_path.read_text(encoding="utf-8")
    if "wavelength" in text.lower():
        return
    wls_s = ", ".join(str(value) for value in wavelengths)
    if not text.endswith("\n"):
        text += "\n"
    text += f"wavelength units = nanometers\nwavelength = {{{wls_s}}}\n"
    hdr_path.write_text(text, encoding="utf-8")


_ENVI_DTYPE_CODES = {
    "uint8": 1,
    "int16": 2,
    "int32": 3,
    "float32": 4,
    "float64": 5,
    "uint16": 12,
    "uint32": 13,
    "int64": 14,
    "uint64": 15,
}


def _write_tiff_hdr(hdr_path: Path, hsi, data_filename: str) -> None:
    """Write an ENVI-style .hdr sidecar describing the saved TIFF cube.

    The cube array is (lines, samples, bands) which maps to ENVI BIP order.
    Replaces the library's default JSON metadata sidecar.
    """
    import numpy as np

    data = hsi.data
    lines, samples, bands = (int(data.shape[0]), int(data.shape[1]), int(data.shape[2]))
    dtype_code = _ENVI_DTYPE_CODES.get(str(np.asarray(data).dtype), 4)
    wavelengths = list(hsi.wavelengths or [])

    out = [
        "ENVI",
        "description = {Scan-Capture HSI cube}",
        f"data file = {data_filename}",
        f"samples = {samples}",
        f"lines = {lines}",
        f"bands = {bands}",
        "header offset = 0",
        "file type = TIFF",
        f"data type = {dtype_code}",
        "interleave = bip",
        "byte order = 0",
    ]
    if wavelengths:
        wls_s = ", ".join(str(value) for value in wavelengths)
        out.append("wavelength units = nanometers")
        out.append(f"wavelength = {{{wls_s}}}")
    hdr_path.write_text("\n".join(out) + "\n", encoding="utf-8")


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
    output_path.parent.mkdir(parents=True, exist_ok=True)

    if output_format == "envi":
        from hs import save_hsi

        base = output_path.with_suffix("") if output_path.suffix else output_path
        dat_path = base.with_suffix(".dat")
        if hsi.wavelengths:
            hsi.metadata = dict(hsi.metadata or {})
            hsi.metadata["wavelengths"] = list(hsi.wavelengths)
        save_hsi(str(dat_path), hsi, metadata_ext="hdr")

        hdr_path = Path(f"{dat_path.with_suffix('')}_metadata.hdr")
        if not hdr_path.is_file():
            raise RuntimeError(f"ENVI header was not created: {hdr_path}")

        if hsi.wavelengths:
            _augment_envi_hdr_wavelengths(hdr_path, list(hsi.wavelengths))

        _patch_envi_hdr_data_file(hdr_path, dat_path.name)
        # Keep legacy {stem}.hdr name for viewer/tools that expect it.
        legacy_hdr = base.with_suffix(".hdr")
        if legacy_hdr != hdr_path:
            legacy_hdr.write_text(hdr_path.read_text(encoding="utf-8"), encoding="utf-8")
            hdr_path = legacy_hdr

        return _hsi_info_from_cube(
            hsi,
            hsi_id=base.name,
            hsi_path=dat_path,
            output_format="envi",
            hdr_path=hdr_path,
        )

    tiff_path = output_path if output_path.suffix.lower() in {".tiff", ".tif"} else output_path.with_suffix(".tiff")
    hsi.save(str(tiff_path))

    # save_hsi() writes a "{stem}_metadata.json" sidecar; replace it with a
    # proper ENVI-style .hdr describing the TIFF cube.
    json_sidecar = tiff_path.with_name(f"{tiff_path.stem}_metadata.json")
    try:
        json_sidecar.unlink(missing_ok=True)
    except Exception:
        pass

    hdr_path = tiff_path.with_suffix(".hdr")
    _write_tiff_hdr(hdr_path, hsi, tiff_path.name)

    return _hsi_info_from_cube(
        hsi,
        hsi_id=tiff_path.stem,
        hsi_path=tiff_path,
        output_format="tiff",
        hdr_path=hdr_path,
    )


class HSIBuilderAdapter:
    def build(
        self,
        params: BuildParams,
        output_path: Path,
        on_progress: Callable[[float, str], None] | None = None,
    ) -> HsiInfo:
        require_hs_library()
        try:
            from hs.build_hsi.builder_params import load_build_metadata
        except ImportError as exc:
            raise HsiLibraryNotAvailableError(
                "fw_monitor_hs is not available. Install the wheel with Python 3.10: "
                "pip install fw_monitor_hs-0.0.6-cp310-cp310-macosx_11_0_arm64.whl "
                f"(import error: {exc})"
            ) from exc

        source_path = Path(params.source_path)
        metadata_path = _resolve_build_metadata(
            source_path,
            Path(params.metadata_path) if params.metadata_path else None,
        )
        source_data_type = params.data_source or _detect_source_data_type(source_path)
        build_params = load_build_metadata(metadata_path)
        _override_build_roi_y(build_params, params.roi_y_start, params.roi_y_end)

        if on_progress:
            on_progress(0.05, "loading source")

        if on_progress:
            on_progress(0.1, "building HSI")

        hsi = _build_cube(source_path, source_data_type, build_params)

        dark_path = Path(params.dark_current_path) if params.dark_current_path else None
        if dark_path is not None:
            if not dark_path.is_file():
                raise FileNotFoundError(f"Dark-current video not found: {dark_path}")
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


@dataclass
class HsiBuildService:
    hsi_dir: Path
    jobs_dir: Path
    backend: str = "fw_monitor_hs"
    _jobs: dict[str, _BuildJob] = field(default_factory=dict)
    _lock: Lock = field(default_factory=Lock, repr=False)

    def _adapter(self) -> HSIBuilderAdapter:
        if self.backend in {"mock"}:
            return MockHSIBuilderAdapter()
        return HSIBuilderAdapter()

    def start_build(self, params: BuildParams) -> str:
        job_id = f"build_{uuid.uuid4().hex[:12]}"
        job = _BuildJob(job_id=job_id, params=params)
        job.thread = Thread(target=self._run_build, args=(job,), daemon=True)
        with self._lock:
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
        profiles = []
        if not calibration_dir.is_dir():
            return profiles
        for profile_dir in sorted(calibration_dir.iterdir()):
            if not profile_dir.is_dir():
                continue
            profile_json = profile_dir / "profile.json"
            if profile_json.is_file():
                with profile_json.open(encoding="utf-8") as file:
                    profiles.append(json.load(file))
            else:
                profiles.append({"name": profile_dir.name})
        return profiles

    def _run_build(self, job: _BuildJob) -> None:
        source = Path(job.params.source_path)
        source_name = source.name.removesuffix("_frames") if source.name.endswith("_frames") else source.stem
        output_name = job.params.output_name or source_name
        output_format = job.params.output_format or "tiff"
        if output_format == "envi":
            output_path = self.hsi_dir / output_name
        else:
            output_path = self.hsi_dir / f"{output_name}.tiff"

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
        job.progress = float(data.get("progress", 0))
        job.stage = data.get("stage")
        job.message = data.get("message")
        job.error = data.get("error")
        if data.get("result"):
            job.result = HsiInfo.model_validate(data["result"])
        return job
