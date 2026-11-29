"""Every user-data path must be built by core/paths.py and nowhere else.

THE BUG THIS GUARDS
    core/paths.py moved the config to %APPDATA%\\EDITH, but main.py still read
    `config/api_keys.json` beside the code. A frozen install therefore never
    saw the key the setup screen had just saved, and sat in an endless
    "Reconnecting in 3s" loop with no error.

    Fixing that one line is not enough: twenty modules built the same kind of
    path by hand. This test walks the source and fails on any path that joins a
    user-data folder without going through core/paths.py, so the next one is
    caught here rather than on somebody's Windows machine.
"""
from __future__ import annotations

import ast
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent

#: core/paths.py IS the single source of these paths. core/cloud.py builds a
#: throwaway sandbox tree inside the cloud workspace, not this machine's data.
OWNERS = {"core/paths.py", "core/cloud.py"}

#: Folder names that hold data the app writes for the user.
USER_DATA_SEGMENTS = {"config", "memory", "certs", "uploads", "logs", "reports"}

#: The public helpers of core/paths.py. A path expression that mentions one of
#: these is routed correctly.
PATH_HELPERS = {
    "app_root", "data_dir", "config_dir", "config_file", "certs_dir",
    "memory_dir", "memory_file", "routines_file", "tasks_dir", "reports_dir",
    "logs_dir", "uploads_dir", "plugins_dir", "bundled_plugins_dir",
}


def _sources() -> list[Path]:
    found = [ROOT / "main.py", ROOT / "ui.py", ROOT / "setup.py"]
    for package in ("core", "gui", "actions", "dashboard", "providers",
                    "plugins", "memory"):
        found.extend(sorted((ROOT / package).rglob("*.py")))
    return [p for p in found if p.is_file()]


def _string_constants(node: ast.AST) -> set[str]:
    return {n.value for n in ast.walk(node)
            if isinstance(n, ast.Constant) and isinstance(n.value, str)}


def _goes_through_paths(node: ast.AST) -> bool:
    return any(isinstance(n, ast.Attribute) and n.attr in PATH_HELPERS
               for n in ast.walk(node))


def _offenders(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    bad: list[str] = []
    for node in ast.walk(tree):
        if not (isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div)):
            continue
        if not (_string_constants(node) & USER_DATA_SEGMENTS):
            continue
        if _goes_through_paths(node):
            continue
        bad.append(f"line {node.lineno}: {ast.unparse(node)[:140]}")
    return bad


@pytest.mark.parametrize("source", _sources(), ids=lambda p: str(p.relative_to(ROOT)))
def test_user_data_path_built_only_by_core_paths(source: Path):
    rel = source.relative_to(ROOT).as_posix()
    if rel in OWNERS:
        pytest.skip("owns its own paths")
    bad = _offenders(source)
    assert not bad, (
        f"{rel} builds a user-data path without core/paths.py:\n  "
        + "\n  ".join(bad)
        + "\nUse core.paths.config_file()/config_dir()/memory_dir()/certs_dir()/"
          "uploads_dir()/logs_dir()/tasks_dir()/reports_dir() instead."
    )
