from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import Response

from services.hsi.viewer import (
    HsiNotFoundError,
    band_to_png,
    hsi_to_info,
    load_hsi_cube,
    resolve_hsi_path,
    synthesize_rgb_png,
)
from shared.schemas.hsi import BuildJobStatus, BuildParams, HsiInfo, RgbSynthesisRequest

router = APIRouter()


@router.get("/presets")
def list_presets():
    return {
        "presets": [
            {
                "id": "scan_video",
                "name": "Scanning capture (video)",
                "description": "Build HSI from a recording (RAW, MKV, or AVI) with build parameters",
            },
            {
                "id": "scan_video_envi",
                "name": "Scanning capture → ENVI",
                "description": "Build HSI cube and save as ENVI .dat + .hdr",
            },
        ]
    }


@router.get("/calibration")
def get_calibration(request: Request):
    service = request.app.state.hsi_service
    calibration_dir = request.app.state.calibration_dir
    profiles = service.list_calibration_profiles(calibration_dir)
    return {"profiles": profiles}


@router.post("/build", status_code=status.HTTP_202_ACCEPTED)
def start_build(request: Request, params: BuildParams):
    service = request.app.state.hsi_service
    output = getattr(request.app.state, "output_settings", None)
    try:
        if output is not None:
            output.validate_current()
        job_id = service.start_build(params)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"job_id": job_id, "status": "queued"}


@router.get("/build/{job_id}", response_model=BuildJobStatus)
def build_status(request: Request, job_id: str) -> BuildJobStatus:
    service = request.app.state.hsi_service
    try:
        return service.get_job_status(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Job not found") from exc


@router.get("/build/{job_id}/result", response_model=HsiInfo)
def build_result(request: Request, job_id: str) -> HsiInfo:
    service = request.app.state.hsi_service
    try:
        status_obj = service.get_job_status(job_id)
        if status_obj.status != "completed":
            raise HTTPException(status_code=409, detail=f"Job status: {status_obj.status}")
        return service.get_job_result(job_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Job not found") from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/{hsi_id}/info", response_model=HsiInfo)
def hsi_info(hsi_id: str, request: Request):
    try:
        path = resolve_hsi_path(hsi_id, request.app.state.hsi_service.hsi_dir)
        hsi = load_hsi_cube(path)
        return hsi_to_info(hsi_id, path, hsi)
    except HsiNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/{hsi_id}/band/{band_index}")
def hsi_band(hsi_id: str, band_index: int, request: Request):
    try:
        path = resolve_hsi_path(hsi_id, request.app.state.hsi_service.hsi_dir)
        hsi = load_hsi_cube(path)
        png = band_to_png(hsi, band_index)
        return Response(content=png, media_type="image/png")
    except HsiNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except IndexError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/{hsi_id}/rgb")
def hsi_rgb(hsi_id: str, body: RgbSynthesisRequest, request: Request):
    try:
        path = resolve_hsi_path(hsi_id, request.app.state.hsi_service.hsi_dir)
        hsi = load_hsi_cube(path)
        png = synthesize_rgb_png(hsi, body)
        return Response(content=png, media_type="image/png")
    except HsiNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, IndexError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
