from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse

from shared.paths import HSI_DIR, RECORDINGS_DIR
from tis_camera.raw_stream import read_raw_metadata

router = APIRouter()


def _safe_data_path(path: str) -> Path:
    candidate = Path(path).resolve()
    data_root = RECORDINGS_DIR.parent.resolve()
    if not str(candidate).startswith(str(data_root)):
        raise HTTPException(status_code=400, detail="Path outside data directory")
    if not candidate.exists():
        raise HTTPException(status_code=404, detail="File not found")
    return candidate


@router.get("/recordings")
def list_recording_files(request: Request):
    recordings_dir: Path = RECORDINGS_DIR
    files = []
    if recordings_dir.is_dir():
        for path in sorted(recordings_dir.iterdir()):
            suffix = path.suffix.lower()
            is_raw = suffix == ".raw"
            if is_raw:
                try:
                    read_raw_metadata(path)
                except (OSError, ValueError):
                    continue
                # The capture publishes its build parameters after closing RAW.
                if not path.with_name(f"{path.stem}_build_params.json").is_file():
                    continue
            if is_raw or suffix in {".avi", ".mp4"} or path.name.endswith("_frames"):
                files.append(
                    {
                        "name": path.name,
                        "path": str(path),
                        "size_bytes": path.stat().st_size if path.is_file() else None,
                    }
                )
    return {"files": files}


@router.get("/hsi")
def list_hsi_files():
    files = []
    seen_ids: set[str] = set()
    if not HSI_DIR.is_dir():
        return {"files": files}

    for path in sorted(HSI_DIR.iterdir()):
        if not path.is_file():
            continue

        suffix = path.suffix.lower()
        if suffix in {".tiff", ".tif", ".npy", ".mat"}:
            files.append(
                {
                    "name": path.name,
                    "path": str(path),
                    "hsi_id": path.stem,
                    "format": "tiff" if suffix in {".tiff", ".tif"} else suffix.lstrip("."),
                    "hdr_path": None,
                    "size_bytes": path.stat().st_size,
                }
            )
            seen_ids.add(path.stem)
        elif suffix == ".dat":
            hdr_path = path.with_suffix(".hdr")
            hsi_id = path.stem
            if hsi_id in seen_ids:
                continue
            files.append(
                {
                    "name": f"{path.name} + {hdr_path.name}" if hdr_path.is_file() else path.name,
                    "path": str(path),
                    "hsi_id": hsi_id,
                    "format": "envi",
                    "hdr_path": str(hdr_path) if hdr_path.is_file() else None,
                    "size_bytes": path.stat().st_size,
                }
            )
            seen_ids.add(hsi_id)

    return {"files": files}


@router.get("/download")
def download_file(path: str):
    file_path = _safe_data_path(path)
    return FileResponse(file_path, filename=file_path.name)
