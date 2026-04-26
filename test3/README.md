# mac-hotkey-screenshot

Small macOS background utility that listens for the `]` or `` ` `` key globally and copies a full-screen screenshot to the current Mac clipboard.

## What it does

- Listens for the `]` key anywhere in macOS.
- Listens for the `` ` `` key anywhere in macOS.
- Runs the native `screencapture -x -c` command.
- Writes logs for startup, key presses, command execution, stdout, stderr, and errors.
- Uses only the Python standard library plus native macOS frameworks through `ctypes`.

## Files

- `main.py` - global hotkey listener and screenshot runner
- `logs/app.log` - runtime logs after the first launch

## Run

```bash
python3 main.py
```

## macOS permissions

This app needs both permissions below or the hotkey / screenshot flow will not work:

1. `System Settings` -> `Privacy & Security` -> `Accessibility`
2. `System Settings` -> `Privacy & Security` -> `Screen Recording`

Add the app that launches Python, for example:

- `Terminal`
- `iTerm`
- your bundled Python app, if you later package it

If Accessibility permission is missing, the app exits immediately with a clear log message instead of pretending the hotkey listener is active.

## Notes

- The app has no visible window. It runs until you stop it with `Ctrl+C`.
- On non-US keyboard layouts, the fallback keycode mapping still targets the physical `]` and `` ` `` keys on a standard Mac keyboard.
- Multi-display capture follows macOS `screencapture` behavior.
- If `screencapture -x -c` fails, check Screen Recording permission for the process that runs Python.
