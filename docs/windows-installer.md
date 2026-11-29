# Windows build and installer

`EDITH-Setup-<version>.exe` is built by the `build-windows` job in
[`release.yml`](../.github/workflows/release.yml), after the `test` job passes,
and attached to the GitHub Release for the tag. See
[releasing.md](releasing.md) for how to start a release.

## What goes into the build

PyInstaller produces a one-folder application at `dist/EDITH/`. The build adds
the files the app reads at runtime:

| Path | Why |
|---|---|
| `core/prompt.txt` | the assistant's system prompt |
| `core/face_model.obj` | the HUD's holographic head |
| `config/jarvis.ico` | window and shortcut icon |
| `dashboard/static/` | the phone dashboard pages |
| `agents/*.md` | background-agent profiles |

The workflow then fails early if any of those is missing from the output, rather
than shipping an installer that launches without them.

Playwright's browsers are **not** bundled. The app installs them on first run
(`python -m playwright install chromium firefox`), because they are several
hundred megabytes and most users never open browser automation.

## The installer

[`installer/edith.iss`](../installer/edith.iss) is Inno Setup 6. The release
version is passed in by the workflow as `/DMyAppVersion=<version>`, so the
installer's `AppVersion` and the file name follow the tag; a plain local build
falls back to the `#define` in the script.

- **Per-user** (`PrivilegesRequired=lowest`): installs to
  `%LOCALAPPDATA%\Programs\EDITH`, no administrator prompt, no Program Files.
- Start-menu shortcut always; desktop shortcut optional.
- **Optional firewall task** adds one `netsh` rule for TCP 8000/8001. This
  replaces the runtime UAC prompt the app used to trigger; declining the task
  is fine and the dashboard then asks later, as before.
- **Optional autostart** writes a `HKCU\...\Run` value.
- Launches the app at the end (`skipifsilent` for unattended installs).
- Uninstall removes the firewall rule and the Run value.

First launch shows the existing setup screen: API key or local engine, then the
normal UI. No terminal is required at any point.

## Portable build

`dist/EDITH-Portable-<version>.zip` contains the same application folder. Unzip anywhere
writable and run `EDITH.exe`; user data still goes to `%APPDATA%\EDITH`, or to
`%EDITH_DATA_DIR%` if you set it.

## Building locally

```powershell
python -m pip install -r requirements-core.txt pyinstaller
python -m PyInstaller --noconfirm --clean --windowed --name EDITH `
  --icon config/jarvis.ico `
  --add-data "core/prompt.txt;core" --add-data "core/face_model.obj;core" `
  --add-data "config/jarvis.ico;config" --add-data "dashboard/static;dashboard/static" `
  --add-data "agents;agents" main.py
& "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" installer\edith.iss
```

If a build fails, test the frozen layout with `EDITH_DATA_DIR` pointed at a
temporary folder: the app must never write inside its own program folder.
