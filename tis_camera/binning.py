from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class SensorBinning:
    """GenICam sensor binning (BinningHorizontal × BinningVertical)."""

    horizontal: int = 1
    vertical: int = 1

    def __post_init__(self) -> None:
        if self.horizontal not in (1, 2) or self.vertical not in (1, 2):
            raise ValueError("Binning factors must be 1 or 2")

    @classmethod
    def from_factors(cls, horizontal: int, vertical: int) -> SensorBinning:
        return cls(horizontal=int(horizontal), vertical=int(vertical))

    @classmethod
    def default(cls) -> SensorBinning:
        return cls(horizontal=1, vertical=1)

    def as_tuple(self) -> tuple[int, int]:
        return self.horizontal, self.vertical

    def label(self) -> str:
        return f"{self.horizontal}x{self.vertical}"
