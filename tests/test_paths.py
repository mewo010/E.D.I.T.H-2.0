"""Path helper: per-user locations, env override, frozen layout, migration."""
from __future__ import annotations

import sys
from pathlib import Path

from core import paths


def test_env_override_wins(tmp_path, monkeypatch):
    monkeypatch.setenv("EDITH_DATA_DIR", str(tmp_path))
    assert paths.data_dir() == tmp_path.resolve()
    assert paths.config_file() == tmp_path.resolve() / "config" / "api_keys.json"
    assert paths.memory_file().parent == tmp_path.resolve() / "memory"


def test_ensure_dirs_creates_skeleton(tmp_path, monkeypatch):
    monkeypatch.setenv("EDITH_DATA_DIR", str(tmp_path))
    paths.ensure_dirs()
    for rel in ("config", "config/certs", "memory", "logs", "uploads", "plugins"):
        assert (tmp_path / rel).is_dir()


def test_default_dir_is_per_user(monkeypatch):
    monkeypatch.delenv("EDITH_DATA_DIR", raising=False)
    d = paths.data_dir()
    assert d.name == "EDITH"
    if sys.platform == "win32":
        assert "AppData" in str(d)
    elif sys.platform == "darwin":
        assert "Application Support" in str(d)
    else:
        assert str(d).endswith(".local/share/EDITH") or "XDG" in str(d) or "share/EDITH" in str(d)


def test_app_root_contains_bundled_files():
    root = paths.app_root()
    assert (root / "core" / "prompt.txt").is_file()


def test_migration_copies_old_files_without_overwriting(tmp_path, monkeypatch):
    old = tmp_path / "old"
    new = tmp_path / "new"
    (old / "config").mkdir(parents=True)
    (old / "config" / "api_keys.json").write_text("OLD", encoding="utf-8")
    (old / "memory").mkdir()
    (old / "memory" / "long_term.json").write_text("MEM", encoding="utf-8")

    monkeypatch.setenv("EDITH_DATA_DIR", str(new))
    monkeypatch.setattr(paths, "legacy_root", lambda: old)
    monkeypatch.setattr(paths, "_migrated", False)

    notes = paths.migrate_legacy_locations()
    assert notes
    assert (new / "config" / "api_keys.json").read_text(encoding="utf-8") == "OLD"
    assert (new / "memory" / "long_term.json").read_text(encoding="utf-8") == "MEM"

    # A second run must not overwrite newer data with the old copy.
    (new / "config" / "api_keys.json").write_text("NEW", encoding="utf-8")
    paths.migrate_legacy_locations(force=True)
    assert (new / "config" / "api_keys.json").read_text(encoding="utf-8") == "NEW"
