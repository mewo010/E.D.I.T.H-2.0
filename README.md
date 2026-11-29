# ⚙️ E.D.I.T.H 2.0

A cross-platform voice assistant that can hear, see, speak and control your
computer — Windows, macOS and Linux. It runs on the Gemini Live API for native
audio, and can be switched to local speech recognition, language models and
voices (Whisper, Ollama, Piper) without changing how you talk to it.

The phone dashboard lets you use the same assistant from a browser on your own
network. Long work — research, drafting, comparisons — is handed to background
agents that write a cited report and announce it when it is ready.

> The full manual (history, every feature, plugin authoring, troubleshooting)
> is in [docs/handbook.md](docs/handbook.md). This file is the short version.

## Download

Every build is attached to a [GitHub Release](../../releases). Cut one by
pushing a `vX.Y.Z` tag or from Actions → Release (see
[docs/releasing.md](docs/releasing.md)).

| Platform | File | Notes |
|---|---|---|
| Windows | `EDITH-Setup-<version>.exe` | per-user installer, no admin prompt |
| Windows | `EDITH-Portable-<version>.zip` | unzip anywhere writable and run `EDITH.exe` |
| Android | `EDITH-<version>.apk` | release build; `EDITH-<version>-debug.apk` when the signing secrets are absent |
| Android | `EDITH-<version>.aab` | Play Store bundle (same `-debug` suffix without secrets) |

`SHA256SUMS.txt` is published with each release:
`sha256sum -c SHA256SUMS.txt`. The Windows binaries are not code-signed, so
SmartScreen asks once — More info → Run anyway.

User data still lives in the per-user folder below, so uninstalling or
installing over an older version never removes your settings or memory.

## Quick start

```bash
python setup.py      # installs the OS-appropriate dependencies + Playwright
python main.py       # starts the assistant
```

Requirements: **Python 3.11–3.13**. On first launch the setup screen asks for a
free Gemini API key; you can choose a local model instead. Everything except
browser automation works without Playwright's browsers; setup retries them for
you if the download fails.

Linux voice actions may need `pactl`, `brightnessctl` or `xdg-utils` from your
package manager. macOS uses built-in `osascript`; Windows needs nothing extra.

## What it does

- **Live conversation** — streaming audio in and out, screen and camera vision,
  wake word and push-to-talk.
- **Computer control** — apps, files, volume, brightness, media, messages.
- **Background tasks** — a task engine with agents written as Markdown files
  (`agents/*.md`), checkpointed after every round, resumable after a restart.
- **Routines** — reminders, briefings, check-ins, quiet hours.
- **Plugins** — drop a file in `plugins/`; it is discovered and enabled
  automatically. See [plugins/_template.py](plugins/_template.py).
- **Phone dashboard** — QR pairing, chat, push-to-talk audio, file transfer and
  a live view, protected by a pairing key, PBKDF2 and AES-256-GCM.
- **Local engines** — replace any of listening, thinking or speaking with a
  provider of your choice, per slot.

## Where your data lives

Settings, memory, certificates, logs and uploads are kept per user, not beside
the code:

| OS | Location |
|---|---|
| Windows | `%APPDATA%\EDITH` |
| macOS | `~/Library/Application Support/EDITH` |
| Linux | `~/.local/share/EDITH` (or `$XDG_DATA_HOME/EDITH`) |

`EDITH_DATA_DIR` overrides it. Files from older versions that kept everything in
the repository are copied there once, without overwriting anything newer.

## Project layout

```
main.py            voice session + tool dispatch (asyncio thread)
ui.py, gui/        the Qt window (Qt main thread only)
core/              engines: gemini, tasks, routines, plugins, paths, diagnostics
actions/           built-in tools (one file each, TOOL dict)
plugins/           user-installable tools (PLUGIN dict)
providers/         optional local/remote STT, LLM and TTS
dashboard/         FastAPI phone dashboard + static pages
memory/            config and long-term memory
agents/, config/   agent profiles and bundled assets
tests/             headless pytest suite
docs/              the handbook and focused guides
```

## Development

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt

pytest                      # headless; no display required
ruff check .
mypy
```

CI runs the same three checks on Ubuntu, Windows and macOS for Python 3.11,
3.12 and 3.13. Read [AGENTS.md](AGENTS.md) before changing `actions/`,
`plugins/` or `gui/`: it records the threading rule that breaks generated code.

## Security

Read [SECURITY.md](SECURITY.md) before exposing the dashboard, installing a
plugin or changing anything under `actions/`. The dashboard is LAN-only by
design and must never be port-forwarded to the internet.

## License

See [LICENSE](LICENSE).
