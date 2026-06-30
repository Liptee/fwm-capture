from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class SensorRoi:
    """Sensor ROI in GenICam coordinates (offset + size)."""

    offset_x: int = 0
    offset_y: int = 0
    width: int = 2048
    height: int = 1536

    @property
    def bottom_right_x(self) -> int:
        return self.offset_x + self.width

    @property
    def bottom_right_y(self) -> int:
        return self.offset_y + self.height

    def to_fw_monitor_roi(self) -> dict[str, list[int]]:
        return {
            "top_left": [self.offset_x, self.offset_y],
            "bottom_right": [self.bottom_right_x, self.bottom_right_y],
        }

    @classmethod
    def from_xywh(cls, x: int, y: int, width: int, height: int) -> SensorRoi:
        return cls(offset_x=x, offset_y=y, width=width, height=height)

    @classmethod
    def full_sensor(cls, width: int, height: int) -> SensorRoi:
        return cls(offset_x=0, offset_y=0, width=width, height=height)

    def align_for_binning(
        self,
        binning_horizontal: int,
        binning_vertical: int,
        *,
        sensor_width: int,
        sensor_height: int,
    ) -> SensorRoi:
        """Snap ROI to binning grid and keep it inside the sensor."""
        bh = max(1, int(binning_horizontal))
        bv = max(1, int(binning_vertical))
        x = max(0, min(self.offset_x, sensor_width - bh))
        y = max(0, min(self.offset_y, sensor_height - bv))
        x -= x % bh
        y -= y % bv
        width = max(bh, self.width - self.width % bh)
        height = max(bv, self.height - self.height % bv)
        width = min(width, sensor_width - x)
        height = min(height, sensor_height - y)
        width -= width % bh
        height -= height % bv
        width = max(bh, width)
        height = max(bv, height)
        return SensorRoi(offset_x=x, offset_y=y, width=width, height=height)
