from __future__ import annotations

import argparse
import logging
import logging.handlers
import sys
from pathlib import Path

from desktop.runtime import (
    InstanceLock,
    LocalServer,
    configure_bundled_libraries,
    default_data_dir,
    open_data_folder,
    prepare_data_dir,
    resource_root,
    webview_gui,
)


def alert(message: str, confirm: bool = False) -> bool:
    if sys.platform == "win32":
        import ctypes

        message_box = ctypes.WinDLL("user32", use_last_error=True).MessageBoxW
        message_box.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint]
        message_box.restype = ctypes.c_int
        # OK/Cancel, warning icon, Cancel as default; failures must not
        # authorize stopping a recording. Informational alerts use OK only.
        flags = 0x00000001 | 0x00000030 | 0x00000100 if confirm else 0x00000040
        if confirm:
            message += "\n\nOK — остановить запись и выйти. Отмена — продолжить работу."
        return message_box(None, message, "CSBS", flags | 0x00002000) == 1

    from AppKit import NSAlert, NSAlertFirstButtonReturn

    dialog = NSAlert.alloc().init()
    dialog.setMessageText_("CSBS")
    dialog.setInformativeText_(message)
    dialog.addButtonWithTitle_("Остановить и выйти" if confirm else "OK")
    if confirm:
        dialog.addButtonWithTitle_("Продолжить работу")
    return dialog.runModal() == NSAlertFirstButtonReturn


def request_close(server: LocalServer) -> bool:
    try:
        if server.stopped:
            return True
        if server.build_active():
            alert("Идёт сборка гиперспектрального куба. Дождитесь её завершения перед выходом.")
            return False
        if server.recording_active() and not alert(
            "Идёт запись или обработка записи. При выходе съёмка остановится; "
            "CSBS дождётся сохранения файла. Это может занять некоторое время.", confirm=True,
        ):
            return False
        if getattr(server, "dark_current_active", lambda: False)() and not alert(
            "Идёт сбор темновых токов. При выходе сбор отменится; неполный профиль не будет сохранён.",
            confirm=True,
        ):
            return False
        # Cocoa's Quit action can terminate the process without returning to
        # Python's finally block. Complete shutdown before allowing that action.
        server.stop()
        return True
    except Exception:
        logging.exception("Cannot finish active operations before closing")
        alert("Не удалось завершить операцию. Повторите выход после её завершения.")
        return False


def main() -> int:
    parser = argparse.ArgumentParser(description="CSBS desktop application")
    parser.add_argument("--data-dir", type=Path)
    parser.add_argument("--self-test", type=Path, metavar="REPORT_JSON")
    args = parser.parse_args()
    resources = resource_root()
    data_dir = (args.data_dir or default_data_dir()).resolve()
    lock = None
    server = None
    try:
        prepare_data_dir(data_dir, resources)
        handler = logging.handlers.RotatingFileHandler(
            data_dir / "logs" / "csbs.log", maxBytes=5_000_000, backupCount=3, encoding="utf-8",
        )
        logging.basicConfig(level=logging.INFO, handlers=[handler],
                            format="%(asctime)s %(levelname)s %(name)s: %(message)s")
        # Some native libraries write progress to stdout even in a windowed app.
        if sys.stdout is None:
            sys.stdout = (data_dir / "logs" / "native.log").open("a", encoding="utf-8", buffering=1)
        if sys.stderr is None:
            sys.stderr = sys.stdout
        configure_bundled_libraries(resources)
        lock = InstanceLock(data_dir)
        if args.self_test:
            from desktop.self_test import run_self_test

            return run_self_test(args.self_test)

        import webview
        if sys.platform == "darwin":
            from desktop.file_dialog import configure_file_dialog

            configure_file_dialog()

        webview.settings["ALLOW_DOWNLOADS"] = True
        server = LocalServer()
        server.start()
        window = webview.create_window(
            "CSBS — Hyperspectral Scan & Build System", f"{server.url}/?v={server.app.version}",
            width=1280, height=850, min_size=(960, 640), background_color="#101820",
        )

        def on_closing():
            return request_close(server)

        window.events.closing += on_closing
        from webview.menu import Menu, MenuAction

        def open_data():
            open_data_folder(data_dir)

        webview.start(gui=webview_gui(), private_mode=False,
                      storage_path=str(data_dir / "webview"),
                      menu=[Menu("Файлы", [MenuAction("Открыть папку данных", open_data)])],
                      localization={"global.quit": "Выйти", "global.cancel": "Отмена",
                                    "global.ok": "OK", "global.saveFile": "Сохранить файл"})
        return 0
    except Exception as exc:
        logging.exception("CSBS startup failed")
        if args.self_test:
            import json
            args.self_test.write_text(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), encoding="utf-8")
        else:
            alert(str(exc))
        return 1
    finally:
        if server:
            server.stop()
        if lock:
            lock.close()


if __name__ == "__main__":
    import multiprocessing

    multiprocessing.freeze_support()
    raise SystemExit(main())
