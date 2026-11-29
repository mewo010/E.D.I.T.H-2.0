"""core/paths.py — one place that decides where this app keeps its files.

Two kinds of file exist side by side, and mixing them up is what makes an
installed build fail in ways a source checkout never does:

* **Read-only resources** — `core/prompt.txt`, `dashboard/static/`, `agents/*.md`,
  the icon. These ship WITH the program. Under PyInstaller they are unpacked to
  a temporary folder (`sys._MEIPASS`), which is the only place they can be read
  from, and which is wiped when the app exits.
* **User data** — the config with the API key, long-term memory, TLS
  certificates, uploads, logs, downloaded plugins. These must survive an
  upgrade, must not need administrator rights, and must never live inside the
  program folder (Program Files is read-only for a per-user install's updater).

Before this module both lived in the repository root, which worked for a source
checkout and broke for everything else: a frozen build tried to write beside a
read-only executable, and an upgrade could overwrite someone's memory.

THE RULE
    app_root()      -> bundled, read-only resources (works frozen)
    data_dir()      -> everything the app writes (per user, writable)

Existing installs are migrated once, on first import, from the old in-repo
locations. Migration is a *copy* the first time and never overwrites a file the
new location already has, so a half-migrated install converges instead of
losing whichever half ran last.

Set EDITH_DATA_DIR to override the user directory (tests, portable installs).
"""
from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

APP_NAME = "EDITH"

#: Subfolders the app owns under the per-user data directory.
_SUBDIRS = ("config", "config/certs", "memory", "memory/tasks", "logs",
            "uploads", "reports", "plugins")


def app_root() -> Path:
    """Directory holding bundled resources, read-only at runtime.

    Frozen: PyInstaller's extraction folder (`_MEIPASS`) when present, else the
    folder beside the executable. Source: the repository root, i.e. this file's
    grandparent.
    """
    if getattr(sys, "frozen", False):
        base = getattr(sys, "_MEIPASS", None)
        return Path(base) if base else Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent.parent


def legacy_root() -> Path:
    """Where the app used to keep *everything*: beside the code."""
    return app_root()


def data_dir() -> Path:
    """The per-user, writable data directory.

    Windows  %APPDATA%/EDITH
    macOS    ~/Library/Application Support/EDITH
    Linux    $XDG_DATA_HOME/EDITH or ~/.local/share/EDITH
    Any      $EDITH_DATA_DIR wins, for portable installs and tests.
    """
    override = os.environ.get("EDITH_DATA_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()

    if sys.platform == "win32":
        base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(base) / APP_NAME
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / APP_NAME
    base = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(base) / APP_NAME


def _sub(name: str) -> Path:
    return data_dir() / name


def config_dir() -> Path:
    return _sub("config")


def config_file() -> Path:
    return config_dir() / "api_keys.json"


def certs_dir() -> Path:
    return config_dir() / "certs"


def memory_dir() -> Path:
    return _sub("memory")


def memory_file() -> Path:
    return memory_dir() / "long_term.json"


def routines_file() -> Path:
    """Scheduled routines, written by core/routines."""
    return memory_dir() / "routines.json"


def tasks_dir() -> Path:
    """Background task checkpoints and reports."""
    return memory_dir() / "tasks"


def reports_dir() -> Path:
    """Finished task reports shown in the content panel."""
    return _sub("reports")


def logs_dir() -> Path:
    return _sub("logs")


def uploads_dir() -> Path:
    return _sub("uploads")


def plugins_dir() -> Path:
    """User-installed plugins, kept apart from the bundled ones."""
    return _sub("plugins")


def bundled_plugins_dir() -> Path:
    return app_root() / "plugins"


def ensure_dirs() -> None:
    """Create the user-data skeleton. Safe to call from any thread, many times."""
    for rel in _SUBDIRS:
        try:
            (data_dir() / rel).mkdir(parents=True, exist_ok=True)
        except OSError:
            # A read-only or missing home directory is a real failure, but not
            # one this helper can fix; callers surface it when a write fails.
            pass


# ── Migration from the old in-repo layout ────────────────────────────────────
# Each entry is (old path relative to the repository / executable folder, new
# destination). Directories are merged file by file; files are copied only when
# the destination does not already exist.
_MIGRATIONS = (
    ("config/api_keys.json", "config"),
    ("config/certs", "config/certs"),
    ("config/whatsapp_web", "config/whatsapp_web"),
    ("memory/long_term.json", "memory"),
    ("memory", "memory"),
    ("uploads", "uploads"),
    ("logs", "logs"),
    ("plugins", "plugins"),
)

_migrated = False


def migrate_legacy_locations(force: bool = False) -> list[str]:
    """Copy user data from the old in-repo folders into the per-user directory.

    Returns human-readable notes about what moved. Never raises: a migration
    that fails must not stop the app from starting, because the old files are
    still there and the app still reads them.
    """
    global _migrated
    if _migrated and not force:
        return []

    notes: list[str] = []
    old = legacy_root()
    new = data_dir()
    if old.resolve() == new.resolve():
        _migrated = True
        return notes

    ensure_dirs()
    for rel, dest_rel in _MIGRATIONS:
        src = old / rel
        dest_root = new / dest_rel
        try:
            if src.is_file():
                target = dest_root / src.name
                if not target.exists():
                    dest_root.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src, target)
                    notes.append(f"{rel} -> {target}")
            elif src.is_dir():
                for item in src.rglob("*"):
                    if not item.is_file():
                        continue
                    target = dest_root / item.relative_to(src)
                    if target.exists():
                        continue
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(item, target)
                if any(dest_root.iterdir()) if dest_root.exists() else False:
                    notes.append(f"{rel}/ -> {dest_root}")
        except OSError as exc:
            print(f"[Paths] could not migrate {rel}: {exc}")

    _migrated = True
    if notes:
        print(f"[Paths] migrated {len(notes)} item(s) into {new}")
    return notes
