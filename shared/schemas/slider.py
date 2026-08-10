from __future__ import annotations

from pydantic import BaseModel


class SliderDevice(BaseModel):
    identifier: str
    name: str
    local_name: str | None = None
    rssi: int | None = None
    device_id: str


class SliderStatus(BaseModel):
    connected: bool = False
    identifier: str | None = None
    name: str | None = None
    model: str | None = None
    firmware: str | None = None
    manufacturer: str | None = None
    device_id: str | None = None
    battery_percent: int | None = None
    low_battery: bool = False
    status_ready: bool = False
    coordinate: int | None = None
    velocity: int | None = None
    point_a: int | None = None
    point_b: int | None = None
    points_ready: bool = False
    jogging: bool = False
    status_warning: str | None = None
    error: str | None = None
