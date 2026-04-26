#!/usr/bin/env python3

from __future__ import annotations

import ctypes
import logging
import signal
import subprocess
import sys
import threading
from dataclasses import dataclass
from pathlib import Path


APP_NAME = "mac-hotkey-screenshot"
LOG_DIR = Path(__file__).resolve().parent / "logs"
LOG_FILE = LOG_DIR / "app.log"
HOTKEYS = {"]", "`"}
KEYCODE_TO_HOTKEY = {
    30: "]",
    50: "`",
}


CG_EVENT_KEY_DOWN = 10
CG_EVENT_KEY_UP = 11
CG_EVENT_TAP_DISABLED_BY_TIMEOUT = 0xFFFFFFFE
CG_EVENT_TAP_DISABLED_BY_USER_INPUT = 0xFFFFFFFF
CG_KEYBOARD_EVENT_KEYCODE = 9

CG_SESSION_EVENT_TAP = 1
CG_HEAD_INSERT_EVENT_TAP = 0
CG_EVENT_TAP_OPTION_LISTEN_ONLY = 1


def configure_logging() -> logging.Logger:
    LOG_DIR.mkdir(parents=True, exist_ok=True)

    logger = logging.getLogger(APP_NAME)
    logger.setLevel(logging.INFO)
    logger.handlers.clear()

    formatter = logging.Formatter(
        fmt="%(asctime)s | %(levelname)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    file_handler = logging.FileHandler(LOG_FILE, encoding="utf-8")
    file_handler.setFormatter(formatter)

    stream_handler = logging.StreamHandler(sys.stdout)
    stream_handler.setFormatter(formatter)

    logger.addHandler(file_handler)
    logger.addHandler(stream_handler)
    logger.propagate = False
    return logger


LOGGER = configure_logging()


def load_framework(path: str) -> ctypes.CDLL:
    try:
        return ctypes.CDLL(path)
    except OSError:
        LOGGER.exception("Failed to load macOS framework: %s", path)
        raise


APPLICATION_SERVICES = load_framework(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices"
)
CORE_FOUNDATION = load_framework(
    "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation"
)


CG_EVENT_TAP_CALLBACK = ctypes.CFUNCTYPE(
    ctypes.c_void_p,
    ctypes.c_void_p,
    ctypes.c_uint32,
    ctypes.c_void_p,
    ctypes.c_void_p,
)


APPLICATION_SERVICES.AXIsProcessTrusted.restype = ctypes.c_bool

APPLICATION_SERVICES.CGEventTapCreate.argtypes = [
    ctypes.c_uint32,
    ctypes.c_uint32,
    ctypes.c_uint32,
    ctypes.c_uint64,
    CG_EVENT_TAP_CALLBACK,
    ctypes.c_void_p,
]
APPLICATION_SERVICES.CGEventTapCreate.restype = ctypes.c_void_p

APPLICATION_SERVICES.CGEventTapEnable.argtypes = [ctypes.c_void_p, ctypes.c_bool]
APPLICATION_SERVICES.CGEventTapEnable.restype = None

APPLICATION_SERVICES.CGEventGetIntegerValueField.argtypes = [
    ctypes.c_void_p,
    ctypes.c_uint32,
]
APPLICATION_SERVICES.CGEventGetIntegerValueField.restype = ctypes.c_int64

APPLICATION_SERVICES.CGEventKeyboardGetUnicodeString.argtypes = [
    ctypes.c_void_p,
    ctypes.c_long,
    ctypes.POINTER(ctypes.c_long),
    ctypes.POINTER(ctypes.c_uint16),
]
APPLICATION_SERVICES.CGEventKeyboardGetUnicodeString.restype = None

CORE_FOUNDATION.CFMachPortCreateRunLoopSource.argtypes = [
    ctypes.c_void_p,
    ctypes.c_void_p,
    ctypes.c_long,
]
CORE_FOUNDATION.CFMachPortCreateRunLoopSource.restype = ctypes.c_void_p

CORE_FOUNDATION.CFRunLoopGetCurrent.argtypes = []
CORE_FOUNDATION.CFRunLoopGetCurrent.restype = ctypes.c_void_p

CORE_FOUNDATION.CFRunLoopAddSource.argtypes = [
    ctypes.c_void_p,
    ctypes.c_void_p,
    ctypes.c_void_p,
]
CORE_FOUNDATION.CFRunLoopAddSource.restype = None

CORE_FOUNDATION.CFRunLoopRunInMode.argtypes = [
    ctypes.c_void_p,
    ctypes.c_double,
    ctypes.c_bool,
]
CORE_FOUNDATION.CFRunLoopRunInMode.restype = ctypes.c_int32

CORE_FOUNDATION.CFRunLoopStop.argtypes = [ctypes.c_void_p]
CORE_FOUNDATION.CFRunLoopStop.restype = None

CORE_FOUNDATION.CFRelease.argtypes = [ctypes.c_void_p]
CORE_FOUNDATION.CFRelease.restype = None


CF_RUN_LOOP_DEFAULT_MODE = ctypes.c_void_p.in_dll(
    CORE_FOUNDATION, "kCFRunLoopDefaultMode"
)


@dataclass
class ScreenshotResult:
    ok: bool
    stdout: str
    stderr: str


class ScreenshotHotkeyApp:
    def __init__(self) -> None:
        self._pressed_hotkeys: set[str] = set()
        self._capture_lock = threading.Lock()
        self._capture_in_progress = False
        self._run_loop: ctypes.c_void_p | None = None
        self._event_tap: ctypes.c_void_p | None = None
        self._run_loop_source: ctypes.c_void_p | None = None
        self._running = True
        self._callback = CG_EVENT_TAP_CALLBACK(self._handle_event)

    def run(self) -> None:
        LOGGER.info("Application starting")
        LOGGER.info("Configured hotkeys: %s", ", ".join(sorted(HOTKEYS)))
        LOGGER.info("Logs are written to %s", LOG_FILE)
        LOGGER.info(
            "This app requires macOS Accessibility and Screen Recording permissions"
        )

        if not self._is_accessibility_allowed():
            raise PermissionError(
                "Accessibility permission is missing. "
                "Enable it in System Settings -> Privacy & Security -> Accessibility."
            )

        self._event_tap = APPLICATION_SERVICES.CGEventTapCreate(
            CG_SESSION_EVENT_TAP,
            CG_HEAD_INSERT_EVENT_TAP,
            CG_EVENT_TAP_OPTION_LISTEN_ONLY,
            (1 << CG_EVENT_KEY_DOWN) | (1 << CG_EVENT_KEY_UP),
            self._callback,
            None,
        )
        if not self._event_tap:
            raise RuntimeError(
                "Failed to create the keyboard event tap. "
                "Accessibility permission may still be missing."
            )

        self._run_loop_source = CORE_FOUNDATION.CFMachPortCreateRunLoopSource(
            None,
            self._event_tap,
            0,
        )
        if not self._run_loop_source:
            raise RuntimeError("Failed to create the run loop source for the event tap.")

        self._run_loop = CORE_FOUNDATION.CFRunLoopGetCurrent()
        CORE_FOUNDATION.CFRunLoopAddSource(
            self._run_loop,
            self._run_loop_source,
            CF_RUN_LOOP_DEFAULT_MODE,
        )
        APPLICATION_SERVICES.CGEventTapEnable(self._event_tap, True)

        LOGGER.info("Keyboard listener started")
        while self._running:
            CORE_FOUNDATION.CFRunLoopRunInMode(CF_RUN_LOOP_DEFAULT_MODE, 0.5, False)

        LOGGER.info("Run loop stopped")

    def stop(self, reason: str) -> None:
        LOGGER.info("Stopping application: %s", reason)
        self._running = False
        if self._run_loop:
            CORE_FOUNDATION.CFRunLoopStop(self._run_loop)

    def cleanup(self) -> None:
        LOGGER.info("Cleaning up app resources")
        if self._run_loop_source:
            CORE_FOUNDATION.CFRelease(self._run_loop_source)
            self._run_loop_source = None
        if self._event_tap:
            CORE_FOUNDATION.CFRelease(self._event_tap)
            self._event_tap = None

    def _handle_event(
        self,
        _proxy: ctypes.c_void_p,
        event_type: int,
        event: ctypes.c_void_p,
        _user_info: ctypes.c_void_p,
    ) -> ctypes.c_void_p:
        try:
            if event_type in (
                CG_EVENT_TAP_DISABLED_BY_TIMEOUT,
                CG_EVENT_TAP_DISABLED_BY_USER_INPUT,
            ):
                LOGGER.warning("Event tap disabled by the system, re-enabling it")
                if self._event_tap:
                    APPLICATION_SERVICES.CGEventTapEnable(self._event_tap, True)
                return event

            if event_type not in (CG_EVENT_KEY_DOWN, CG_EVENT_KEY_UP):
                return event

            keycode = int(
                APPLICATION_SERVICES.CGEventGetIntegerValueField(
                    event,
                    CG_KEYBOARD_EVENT_KEYCODE,
                )
            )
            event_character = self._extract_character(event)
            hotkey = KEYCODE_TO_HOTKEY.get(keycode)

            LOGGER.info(
                "Keyboard event received: type=%s keycode=%s character=%r",
                event_type,
                keycode,
                event_character,
            )

            matched_hotkey = hotkey or (
                event_character if event_character in HOTKEYS else None
            )
            if not matched_hotkey:
                return event

            if event_type == CG_EVENT_KEY_DOWN:
                if matched_hotkey in self._pressed_hotkeys:
                    LOGGER.info(
                        "Hotkey %r is still held down, skipping duplicate trigger",
                        matched_hotkey,
                    )
                    return event

                self._pressed_hotkeys.add(matched_hotkey)
                LOGGER.info("Hotkey matched: %r", matched_hotkey)
                threading.Thread(
                    target=self._capture_to_clipboard,
                    kwargs={"trigger_key": matched_hotkey},
                    daemon=True,
                ).start()
                return event

            self._pressed_hotkeys.discard(matched_hotkey)
            LOGGER.info("Key released: %r", matched_hotkey)
            return event
        except Exception:
            LOGGER.exception("Unhandled error while processing a keyboard event")
            return event

    @staticmethod
    def _extract_character(event: ctypes.c_void_p) -> str | None:
        length = ctypes.c_long(0)
        buffer = (ctypes.c_uint16 * 8)()

        APPLICATION_SERVICES.CGEventKeyboardGetUnicodeString(
            event,
            len(buffer),
            ctypes.byref(length),
            buffer,
        )

        if length.value <= 0:
            return None

        return "".join(chr(buffer[index]) for index in range(length.value))

    @staticmethod
    def _is_accessibility_allowed() -> bool:
        trusted = bool(APPLICATION_SERVICES.AXIsProcessTrusted())
        LOGGER.info("Accessibility trust status: %s", trusted)
        return trusted

    def _capture_to_clipboard(self, trigger_key: str) -> None:
        with self._capture_lock:
            if self._capture_in_progress:
                LOGGER.warning(
                    "Screenshot already in progress, ignoring trigger from %r",
                    trigger_key,
                )
                return
            self._capture_in_progress = True

        try:
            command = ["screencapture", "-x", "-c"]
            LOGGER.info("Executing screenshot command: %s", command)

            completed = subprocess.run(
                command,
                capture_output=True,
                text=True,
                check=False,
            )

            result = ScreenshotResult(
                ok=completed.returncode == 0,
                stdout=(completed.stdout or "").strip(),
                stderr=(completed.stderr or "").strip(),
            )

            LOGGER.info("Screenshot command finished with exit code %s", completed.returncode)
            LOGGER.info("Command stdout: %s", result.stdout or "<empty>")
            LOGGER.info("Command stderr: %s", result.stderr or "<empty>")

            if result.ok:
                LOGGER.info(
                    "Screenshot copied to clipboard successfully after hotkey %r",
                    trigger_key,
                )
            else:
                LOGGER.error(
                    "Screenshot command failed after hotkey %r",
                    trigger_key,
                )
        except Exception:
            LOGGER.exception(
                "Unhandled error while executing screenshot for hotkey %r",
                trigger_key,
            )
        finally:
            with self._capture_lock:
                self._capture_in_progress = False


def install_signal_handlers(app: ScreenshotHotkeyApp) -> None:
    def _handle_signal(signum: int, _frame: object) -> None:
        LOGGER.info("Signal received: %s", signum)
        app.stop(reason=f"signal {signum}")

    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)


def main() -> int:
    app = ScreenshotHotkeyApp()
    install_signal_handlers(app)

    try:
        app.run()
        return 0
    except KeyboardInterrupt:
        LOGGER.info("KeyboardInterrupt received")
        app.stop(reason="keyboard interrupt")
        return 0
    except Exception:
        LOGGER.exception("Fatal application error")
        return 1
    finally:
        app.cleanup()


if __name__ == "__main__":
    raise SystemExit(main())
