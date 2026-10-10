from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from tis_camera.backend import get_camera_backend
from tis_camera.gentl_env import ensure_gentl_path

from services.capture.service import CaptureService
from services.calibration.service import CalibrationService
from services.hsi.service import HsiBuildService
from services.web_api.routers import calibration, camera, dark_current, files, hsi, recording, ws
from shared.paths import (
    CALIBRATION_DIR,
    DARK_CURRENT_DIR,
    DEFAULT_CALIBRATION_PROFILE,
    HSI_DIR,
    JOBS_DIR,
    PROJECT_ROOT,
    RECORDINGS_DIR,
)

FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_gentl_path()
    RECORDINGS_DIR.mkdir(parents=True, exist_ok=True)
    HSI_DIR.mkdir(parents=True, exist_ok=True)
    JOBS_DIR.mkdir(parents=True, exist_ok=True)

    app.state.capture_service = CaptureService(
        recordings_dir=RECORDINGS_DIR,
        calibration_dir=CALIBRATION_DIR,
        dark_current_dir=DARK_CURRENT_DIR,
    )
    hsi_backend = os.environ.get("HSI_BACKEND", "native")
    if hsi_backend in {"fw-monitor", "fw_monitor_hs"}:
        hsi_backend = "native"
    app.state.hsi_service = HsiBuildService(
        hsi_dir=HSI_DIR,
        jobs_dir=JOBS_DIR,
        backend=hsi_backend,
        calibration_dir=CALIBRATION_DIR,
        dark_current_dir=DARK_CURRENT_DIR,
    )
    app.state.calibration_service = CalibrationService(PROJECT_ROOT / "calib.json", CALIBRATION_DIR)
    app.state.calibration_dir = CALIBRATION_DIR
    app.state.default_calibration_profile = DEFAULT_CALIBRATION_PROFILE
    try:
        yield
    finally:
        await asyncio.to_thread(app.state.capture_service.finish_dark_current)
        await app.state.capture_service.disconnect()
        get_camera_backend().shutdown_library()


def create_app() -> FastAPI:
    app = FastAPI(
        title="HSI Web API",
        version="0.3.6",
        description="API управления гиперспектральной системой съёмки",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:8000",
            "http://127.0.0.1:8000",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(calibration.router, prefix="/api/v1/calibration", tags=["calibration"])
    app.include_router(dark_current.router, prefix="/api/v1/dark-current", tags=["dark-current"])
    app.include_router(camera.router, prefix="/api/v1/camera", tags=["camera"])
    app.include_router(recording.router, prefix="/api/v1/recording", tags=["recording"])
    app.include_router(hsi.router, prefix="/api/v1/hsi", tags=["hsi"])
    app.include_router(files.router, prefix="/api/v1/files", tags=["files"])
    app.include_router(ws.router, prefix="/ws", tags=["websocket"])

    @app.get("/health")
    def health():
        return {"status": "ok"}

    if FRONTEND_DIST.is_dir():
        index_html = FRONTEND_DIST / "index.html"
        assets_dir = FRONTEND_DIST / "assets"

        @app.get("/")
        def spa_index():
            if index_html.is_file():
                return FileResponse(index_html, media_type="text/html", headers={"Cache-Control": "no-store"})
            return {"detail": "Frontend not built"}

        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/{full_path:path}")
        def spa_fallback(full_path: str):
            if full_path.startswith("api/") or full_path.startswith("ws/"):
                return {"detail": "Not Found"}
            if index_html.is_file():
                return FileResponse(index_html, media_type="text/html", headers={"Cache-Control": "no-store"})
            return {"detail": "Frontend not built"}

    return app
