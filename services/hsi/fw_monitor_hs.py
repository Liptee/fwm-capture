from __future__ import annotations


class HsiLibraryNotAvailableError(RuntimeError):
    pass


def require_hs_library() -> None:
    try:
        import hs  # noqa: F401
    except ImportError as exc:
        raise HsiLibraryNotAvailableError(
            "fw_monitor_hs is not installed. Use Python 3.10 and run: "
            "pip install fw_monitor_hs-0.0.6-cp310-cp310-macosx_11_0_arm64.whl "
            f"(import error: {exc})"
        ) from exc
