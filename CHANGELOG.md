# Changelog

All notable changes to E.D.I.T.H 2.0. The project previously used release names
(Mark LII…LVII); those remain in `docs/handbook.md`.

## [Unreleased]

### Changed

- Product is named **E.D.I.T.H 2.0** everywhere user-visible (setup script,
  window title, readme). Internal identifiers and saved settings are unchanged.
- Config, memory, certificates, uploads, logs and downloaded plugins now live in
  a per-user data directory (`%APPDATA%/EDITH`, `Application Support/EDITH`,
  `~/.local/share/EDITH`) instead of beside the code. Old files are migrated
  once, without overwriting newer ones. `EDITH_DATA_DIR` overrides the location,
  and frozen builds work.
- Dependencies split into `requirements-core.txt`, `requirements-optional.txt`
  and `requirements-dev.txt`; `requirements.txt` still installs core + optional.
  `requirements.lock` pins the resolved environment.
- The 95 KB readme became a short `README.md` plus the full manual in
  `docs/handbook.md`.

### Added

- Headless pytest suite (69 tests) for config, memory, plugin/action loaders,
  task and routine engines, dashboard crypto, undo, paths and diagnostics.
- `ruff` and `mypy` configuration, with the five most critical modules typed.
- `SECURITY.md` threat model and `docs/` index.
- Rotating file logging (5 MB × 5) and an **EXPORT DIAGNOSTICS** button that
  zips logs and a redacted config.
- Versioned `/api/v1` beside the web dashboard, which is unchanged: QR pairing
  (`edith://pair?…` carrying host, port, certificate fingerprint and a one-use
  code), per-device tokens with read-only / assistant / full-control
  permissions, a paired-device list with revoke, **DISCONNECT ALL DEVICES** in
  the PC settings drawer, an audit log, mDNS advertising, a WebSocket event
  stream (listening/thinking/speaking, streamed replies, tasks, routines,
  reminders, confirmations), chat, file upload and download, PC screenshot,
  quick actions (lock, volume, media, open app, Wake-on-LAN info), push-to-talk
  audio in and out, and phone approval of dangerous actions through the
  existing confirmation gate. Rate limiting, constant-time comparison and
  AES-GCM carry over from the dashboard. See `docs/api.md`.
- `mobile/` — Flutter Android companion: QR pairing with a pinned certificate
  fingerprint, streaming chat, push-to-talk, live status, tasks and routines,
  reminders, file transfer, PC screen, quick actions, paired-device settings,
  biometric/PIN lock, tokens in secure storage, local notifications, an
  in-app remote-access guide with Tailscale/WireGuard detection, and a
  mock-server demo mode that runs without a PC.
- `CHANGELOG.md`.
- CI for Ubuntu, Windows and macOS on Python 3.11-3.13 (ruff, mypy, pytest,
  secret scan), a Windows PyInstaller + Inno Setup build producing
  `EDITH-Setup.exe` and a portable zip, an Android workflow that signs when the
  keystore secrets exist and falls back to a debug-signed APK/AAB otherwise
  (Flutter pinned to 3.50.1, analyze and tests before the build), a tag-driven
  release with SHA256 checksums, CodeQL and Dependabot.

### Fixed

- Linux firewall setup referenced an undefined `port`, so the dashboard was
  never opened on a machine with ufw/firewalld active.
- `dev_agent` could write generated files outside the project; paths are now
  confined and run commands are allow-listed with no shell.
- Dashboard download could address the uploads parent directory through a bare
  `..`; the resolved path is checked.
- Dead locals and redundant re-imports found by ruff; a loop-closure capture in
  the Live session wrapper.
