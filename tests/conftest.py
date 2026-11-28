"""Shared pytest setup: headless Qt and an isolated per-user data directory.

The environment is configured *before* any project module is imported, because
memory/config_manager.py and memory/memory_manager.py read their paths once at
import time. Every test that writes settings or memory additionally points the
module's path at its own tmp_path, so tests never depend on order.
"""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ["EDITH_DATA_DIR"] = tempfile.mkdtemp(prefix="edith-test-")


import pytest  # noqa: E402


@pytest.fixture()
def isolated_config(tmp_path, monkeypatch):
    """Point config_manager at a fresh config directory for one test."""
    from memory import config_manager as cm

    cfg_dir = tmp_path / "config"
    cfg_dir.mkdir()
    monkeypatch.setattr(cm, "CONFIG_DIR", cfg_dir)
    monkeypatch.setattr(cm, "CONFIG_FILE", cfg_dir / "api_keys.json")
    return cm


@pytest.fixture()
def isolated_memory(tmp_path, monkeypatch):
    """Point memory_manager at a fresh long_term.json for one test."""
    from memory import memory_manager as mm

    path = tmp_path / "memory" / "long_term.json"
    path.parent.mkdir(parents=True)
    monkeypatch.setattr(mm, "MEMORY_PATH", path)
    return mm
