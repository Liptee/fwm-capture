from __future__ import annotations

import sys
from types import ModuleType


def get_camera_backend() -> ModuleType:
    if sys.platform == "darwin":
        from tis_camera import aravis_backend

        return aravis_backend

    from tis_camera import ic4_backend

    return ic4_backend
