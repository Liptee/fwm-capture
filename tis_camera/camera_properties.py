from __future__ import annotations

from shared.schemas.camera import CameraProperty


def properties_from_limits(limits: dict) -> list[CameraProperty]:
    properties: list[CameraProperty] = []

    exposure = limits.get("exposure_us")
    if exposure:
        properties.append(
            CameraProperty(
                id="ExposureTime",
                type="float",
                value=float(exposure.get("value", exposure.get("min", 10000))),
                min=exposure.get("min"),
                max=exposure.get("max"),
                unit="us",
            )
        )

    gain = limits.get("gain_db")
    if gain:
        properties.append(
            CameraProperty(
                id="Gain",
                type="float",
                value=float(gain.get("value", gain.get("min", 0))),
                min=gain.get("min"),
                max=gain.get("max"),
                unit="dB",
            )
        )

    return properties
