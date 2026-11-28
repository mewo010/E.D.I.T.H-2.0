"""Plugin loader: discovery, validation, collisions, and a run() that never raises."""
from __future__ import annotations

import textwrap

from core.plugin_loader import discover_plugins

VALID = textwrap.dedent('''
    PLUGIN = {
        "name": "greet",
        "description": "Say hello.",
        "parameters": {"type": "OBJECT", "properties": {}},
    }

    def run(parameters, player=None):
        return "hello from the plugin"
''')


def _write(tmp_path, name, source):
    path = tmp_path / name
    path.write_text(textwrap.dedent(source), encoding="utf-8")
    return path


def test_valid_plugin_is_discovered_and_runs(tmp_path):
    _write(tmp_path, "greet.py", VALID)
    registry = discover_plugins(tmp_path, set(), logger=lambda _m: None)
    assert registry.has("greet")
    assert registry.run("greet", {}) == "hello from the plugin"


def test_missing_plugin_dict_is_rejected(tmp_path):
    _write(tmp_path, "broken.py", "def run(parameters):\n    return 'x'\n")
    registry = discover_plugins(tmp_path, set(), logger=lambda _m: None)
    rows = {row["name"]: row for row in registry.list_for_ui()}
    assert rows["broken"]["valid"] is False
    assert "PLUGIN" in rows["broken"]["error"]


def test_collision_with_core_tool_is_rejected(tmp_path):
    _write(tmp_path, "greet.py", VALID)
    registry = discover_plugins(tmp_path, {"greet"}, logger=lambda _m: None)
    assert not registry.has("greet")


def test_duplicate_names_keep_the_first(tmp_path):
    _write(tmp_path, "a_greet.py", VALID)
    _write(tmp_path, "b_greet.py", VALID.replace("hello from the plugin", "second"))
    registry = discover_plugins(tmp_path, set(), logger=lambda _m: None)
    assert registry.run("greet", {}) == "hello from the plugin"


def test_helper_files_are_skipped(tmp_path):
    _write(tmp_path, "_helper.py", "raise RuntimeError('should not load')")
    registry = discover_plugins(tmp_path, set(), logger=lambda _m: None)
    assert registry.list_for_ui() == []


def test_run_swallows_a_crash(tmp_path):
    _write(tmp_path, "crash.py", '''
        PLUGIN = {"name": "crash", "description": "d",
                  "parameters": {"type": "OBJECT", "properties": {}}}
        def run(parameters, player=None):
            raise ValueError("boom")
    ''')
    registry = discover_plugins(tmp_path, set(), logger=lambda _m: None)
    result = registry.run("crash", {})
    assert isinstance(result, str)
    assert "boom" in result


def test_kwargs_are_passed_only_when_declared(tmp_path):
    _write(tmp_path, "minimal.py", '''
        PLUGIN = {"name": "minimal", "description": "d",
                  "parameters": {"type": "OBJECT", "properties": {}}}
        seen = {}
        def run(parameters):
            return "ok"
    ''')
    registry = discover_plugins(tmp_path, set(), logger=lambda _m: None)
    assert registry.run("minimal", {}, player=object(), session_memory={}) == "ok"
