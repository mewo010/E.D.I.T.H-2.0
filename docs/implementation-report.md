# Implementation report — E.D.I.T.H 2.0 hardening

Date: 2026-11-28. This records exactly what was delivered, what was verified by
running it, and what was not built.

## Delivered and verified

### Phase 1 — audit and improvements

| Item | Status | Evidence |
|---|---|---|
| Product naming | Done | `setup.py`, `README.md`, `gui/theme.py::APP_VERSION`; internal keys unchanged |
| Headless pytest suite | Done, 69 tests | `pytest` passes with `QT_QPA_PLATFORM=offscreen` |
| Config/memory/loaders/tasks/routines/dashboard/undo coverage | Done | `tests/` |
| ruff + mypy | Done | both clean; mypy covers 5 critical modules |
| Real bugs fixed | Done | Linux `port` NameError, dev_agent path escape, download traversal, dead locals, loop closure |
| SECURITY.md | Done | threat model, guarantees, out of scope |
| Per-user data dir + migration | Done | `core/paths.py`, `tests/test_paths.py` |
| Rotating logs + Export diagnostics | Done | `core/diagnostics.py`, button in SETUP drawer |
| Requirements split + lock | Done | `requirements-core/optional/dev/lock.txt` |
| README slimmed + docs/ | Done | `README.md`, `docs/handbook.md` |
| Split oversized files (1.5) | **Not done** | see "Not delivered" |

### Phase 3 — GitHub Actions

Added, YAML-parsed and secret-scanned:

- `ci.yml` — Ubuntu/Windows/macOS × Python 3.11/3.12/3.13: ruff, mypy, pytest,
  secret scan; Flutter analyze/test when `mobile/pubspec.yaml` exists.
- `windows.yml` — PyInstaller folder build with prompt/face/icon/static/agents,
  a check that they landed, Inno Setup → `EDITH-Setup.exe`, portable zip.
- `android.yml` — signed APK/AAB when the four keystore secrets exist, otherwise
  a clearly named debug APK.
- `release.yml` — on `v*`: installer, portable zip, signed/debug APK, AAB and
  `SHA256SUMS.txt` attached to the Release.
- `codeql.yml`, `dependabot.yml`, `scripts/check_secrets.py`.
- `installer/edith.iss` — per-user install, shortcuts, optional firewall rule,
  optional autostart, launch at end.
- `docs/windows-installer.md`, `docs/android-signing.md`.

## Not delivered

### Split of `main.py`, `gui/window.py`, `core/cloud.py` (Phase 1.5)

Not attempted. These are 3 000-, 2 960- and 2 930-line modules whose behaviour
the new tests only partially cover; a mechanical split without the GUI and
cloud paths exercised would be a large unreviewed diff presented as "no
behaviour change". It is the one Phase 1 item deliberately deferred.

### Phase 2 — Flutter mobile app and `/api/v1`

Not built. No `mobile/` directory exists, so the Flutter CI and Android jobs
explicitly detect the absence and report success without building. The web
dashboard, its pairing flow, AES-GCM layer, rate limiting and revoke button are
unchanged and still work as before. Remote-access guidance beyond SECURITY.md
was not written because the app has no client to configure.

### Phase 4 — extra features

Not built (auto-update, share sheet, clipboard sync, encrypted backup, offline
preset, plugin manifests, translations, widget). Phase 4 was explicitly
conditional on earlier quality; earlier phases consumed the budget.

## What could not be run here

| Thing | Why | What was done instead |
|---|---|---|
| Windows installer build | Linux runner only; no Windows/Inno Setup | Workflow and `.iss` written and YAML-validated; file paths match the repository |
| Frozen app launch | Needs a Windows build | Explicit `--add-data` list and a post-build existence check in the workflow |
| Flutter analyze/build | No `mobile/` app | Jobs guard on `pubspec.yaml` |
| GUI button appearance | PyQt6 not installed, no display | `gui/window.py` compiles; button follows the existing `_btn` pattern |
| Dashboard over a real phone | No device/browser session | Crypto, KDF and traversal helpers unit-tested |
| Lock on Windows/macOS | Resolved on Linux | Windows-only packages excluded by marker and documented in the lock header |

## Known issues

- `mypy` is limited to five modules; the Qt, provider and cloud trees are
  untyped. Widening `files` in `pyproject.toml` is the next step, module by
  module.
- `ruff` deliberately does not enable formatting or `F401`; the legacy tree has
  hundreds of them and removing unused imports by guesswork can change
  side-effect imports.
- The dashboard still binds `0.0.0.0` on the LAN. SECURITY.md states it must
  never be port-forwarded; that is documentation, not a technical control.
- `requirements.lock` is a Linux resolution. Regenerate per platform if a
  fully reproducible Windows build is required.
