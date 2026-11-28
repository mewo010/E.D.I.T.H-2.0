"""core/diagnostics.py — rotating logs and a redacted support bundle.

Two jobs, both about the same problem: when something goes wrong the only
useful evidence is on the user's machine, and the only way to get it is to ask
them to send it. So the log must exist without a console window (a PythonW /
PyInstaller launch has none), must not grow without bound, and the bundle the
user exports must not contain their API keys.

WHAT IS DELIBERATELY LEFT OUT OF THE BUNDLE
    config/certs/       the TLS private key lives there
    memory/             personal facts about the user
    uploads/            whatever they sent themselves

Included: a system description, the log files, and api_keys.json with every
secret-shaped field replaced. `redact()` is the single place that decision is
made, and it is tested.
"""
from __future__ import annotations

import json
import logging
import platform
import re
import sys
import zipfile
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path

from core import paths

LOG_NAME = "edith.log"
LOG_MAX_BYTES = 5 * 1024 * 1024
LOG_BACKUPS = 5

#: Field names (after lowercasing and stripping punctuation) that always hold a
#: secret. Matched against whole "words" inside the key, so `monkey_count` is
#: not mistaken for a token while `device_token` is.
_SECRET_WORDS = {
    "key", "keys", "token", "tokens", "secret", "secrets", "password",
    "passwd", "pin", "cookie", "authorization", "credential", "credentials",
    "apikey", "private", "passphrase",
}

#: Values that look like a credential even when the field name does not say so.
_VALUE_PATTERNS = (
    re.compile(r"AIza[0-9A-Za-z_\-]{20,}"),          # Google API keys
    re.compile(r"sk-[0-9A-Za-z_\-]{16,}"),           # OpenAI-style keys
    re.compile(r"(?i)bearer\s+[0-9A-Za-z._\-]{16,}"),
    re.compile(r"(?i)(?:token|key|secret)=\S{12,}"),
)

_REDACTED = "[REDACTED]"


def _is_secret_key(key: str) -> bool:
    words = re.split(r"[^a-z0-9]+", str(key).lower())
    return any(w in _SECRET_WORDS for w in words if w)


def redact(value, _key: str = ""):
    """Return `value` with every secret-shaped key or string replaced.

    Recurses through dicts and lists. Strings under a secret key are replaced
    whole; strings under an ordinary key are scanned for credential-shaped
    substrings so a key pasted into a free-text setting does not leak either.
    """
    if isinstance(value, dict):
        return {k: (_REDACTED if _is_secret_key(k) else redact(v, str(k)))
                for k, v in value.items()}
    if isinstance(value, list):
        return [redact(v, _key) for v in value]
    if isinstance(value, str) and not _is_secret_key(_key):
        out = value
        for pat in _VALUE_PATTERNS:
            out = pat.sub(_REDACTED, out)
        return out
    return value


def redact_text(text: str) -> str:
    """Redact credential-shaped substrings in a log line."""
    out = text
    for pat in _VALUE_PATTERNS:
        out = pat.sub(_REDACTED, out)
    return out


def setup_logging(level: int = logging.INFO) -> Path | None:
    """Attach a rotating file handler and a console handler, once per process.

    Safe to call from main() and from a test: a second call adds nothing.
    Returns the log path, or None when the data directory is not writable.
    """
    root = logging.getLogger()
    if getattr(root, "_edith_configured", False):
        return getattr(root, "_edith_log_path", None)

    fmt = logging.Formatter("%(asctime)s %(levelname)-7s %(name)s: %(message)s",
                            datefmt="%Y-%m-%d %H:%M:%S")
    root.setLevel(level)

    log_path = paths.logs_dir() / LOG_NAME
    try:
        paths.logs_dir().mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(log_path, maxBytes=LOG_MAX_BYTES,
                                      backupCount=LOG_BACKUPS, encoding="utf-8")
        handler.setFormatter(fmt)
        root.addHandler(handler)
    except OSError:
        log_path = None

    # A windowed launch has no stderr at all; adding a StreamHandler to None
    # would raise on the first message rather than at setup time.
    if sys.stderr is not None:
        console = logging.StreamHandler()
        console.setFormatter(fmt)
        root.addHandler(console)

    root._edith_configured = True          # type: ignore[attr-defined]
    root._edith_log_path = log_path        # type: ignore[attr-defined]
    return log_path


def _system_report() -> str:
    try:
        from gui.theme import APP_VERSION
    except Exception:
        APP_VERSION = "unknown"
    lines = [
        f"EDITH diagnostics — {datetime.now(timezone.utc).isoformat()}",
        f"product:     {APP_VERSION}",
        f"python:      {platform.python_version()} ({sys.executable})",
        f"platform:    {platform.platform()}",
        f"machine:     {platform.machine()}",
        f"frozen:      {bool(getattr(sys, 'frozen', False))}",
        f"data dir:    {paths.data_dir()}",
        f"app root:    {paths.app_root()}",
    ]
    return "\n".join(lines) + "\n"


def _tail(path: Path, max_lines: int = 5000) -> str:
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return ""
    return redact_text("\n".join(lines[-max_lines:])) + "\n"


def export_diagnostics(dest: str | Path) -> Path:
    """Write a support bundle to `dest`. Returns the path written.

    The config is redacted with redact(); certificates, memory and uploads are
    not included at all. Never raises for a missing optional file — a bundle
    without the config is still worth having.
    """
    dest = Path(dest)
    if dest.suffix.lower() != ".zip":
        dest = dest.with_suffix(dest.suffix + ".zip")
    dest.parent.mkdir(parents=True, exist_ok=True)

    with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("diagnostics.txt", _system_report())

        cfg_file = paths.config_file()
        if cfg_file.exists():
            try:
                data = json.loads(cfg_file.read_text(encoding="utf-8"))
            except Exception:
                data = {"_error": "config could not be parsed"}
            zf.writestr("config-redacted.json",
                        json.dumps(redact(data), indent=2, ensure_ascii=False))

        logs = paths.logs_dir()
        if logs.is_dir():
            for log in sorted(logs.glob("*.log*")):
                if log.is_file():
                    zf.writestr(f"logs/{log.name}", _tail(log))

    return dest


if __name__ == "__main__":  # pragma: no cover - manual use
    out = export_diagnostics(Path.home() / "edith-diagnostics.zip")
    print(out)
