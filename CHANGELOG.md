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
- `CHANGELOG.md`.
- CI for Ubuntu, Windows and macOS on Python 3.11-3.13 (ruff, mypy, pytest,
  secret scan), a Windows PyInstaller + Inno Setup build producing
  `EDITH-Setup.exe` and a portable zip, an Android workflow that signs when the
  keystore secrets exist and falls back to a debug APK otherwise, a tag-driven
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
