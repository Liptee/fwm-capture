from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from services.slider.service import DEFAULT_JOG_SPEED, SETUP_JOG_SPEED
from shared.schemas.slider import SliderDevice, SliderStatus


router = APIRouter()


class SliderConnectRequest(BaseModel):
    identifier: str


class SliderJogRequest(BaseModel):
    direction: Literal["left", "right"]
    speed: int = Field(default=SETUP_JOG_SPEED, ge=1, le=DEFAULT_JOG_SPEED)
    sequence: int | None = Field(default=None, ge=0)


class SliderStopRequest(BaseModel):
    sequence: int | None = Field(default=None, ge=0)


@router.get("/devices", response_model=list[SliderDevice])
async def slider_devices(
    request: Request,
    timeout_s: float = Query(default=6.0, ge=1.0, le=15.0),
) -> list[SliderDevice]:
    try:
        return await request.app.state.slider_service.scan(timeout_s)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/status", response_model=SliderStatus)
async def slider_status(request: Request) -> SliderStatus:
    return await request.app.state.slider_service.get_status()


@router.post("/connect", response_model=SliderStatus)
async def slider_connect(request: Request, body: SliderConnectRequest) -> SliderStatus:
    try:
        return await request.app.state.slider_service.connect(body.identifier)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/disconnect", response_model=SliderStatus)
async def slider_disconnect(request: Request) -> SliderStatus:
    await request.app.state.slider_service.disconnect()
    return await request.app.state.slider_service.get_status(refresh=False)


@router.post("/jog", response_model=SliderStatus)
async def slider_jog(request: Request, body: SliderJogRequest) -> SliderStatus:
    try:
        return await request.app.state.slider_service.jog(
            body.direction,
            body.speed,
            sequence=body.sequence,
        )
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/stop", response_model=SliderStatus)
async def slider_stop(
    request: Request, body: SliderStopRequest | None = None
) -> SliderStatus:
    try:
        return await request.app.state.slider_service.stop(
            sequence=body.sequence if body else None
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/emergency-stop", response_model=SliderStatus)
async def slider_emergency_stop(
    request: Request, body: SliderStopRequest | None = None
) -> SliderStatus:
    try:
        return await request.app.state.slider_service.emergency_stop(
            sequence=body.sequence if body else None
        )
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/points/{point}", response_model=SliderStatus)
async def slider_set_point(
    request: Request, point: Literal["a", "b"]
) -> SliderStatus:
    try:
        return await request.app.state.slider_service.set_point(point)
    except (RuntimeError, ValueError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
