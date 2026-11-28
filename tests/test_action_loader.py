"""Action loader: TOOL validation, reserved names, dispatch and metadata stripping."""
from __future__ import annotations

import textwrap

from core.action_loader import discover_actions, strip_meta

VALID = '''
def handler(parameters, player=None, speak=None):
    return "echo:" + str(parameters.get("text"))

TOOL = {
    "name": "echo_tool",
    "description": "Echo the text.",
    "parameters": {"type": "OBJECT", "properties": {"text": {"type": "STRING"}}},
    "handler": handler,
}
'''


def _write(tmp_path, name, source):
    (tmp_path / name).write_text(textwrap.dedent(source), encoding="utf-8")


def test_valid_action_runs_with_declared_kwargs(tmp_path):
    _write(tmp_path, "echo_tool.py", VALID)
    registry = discover_actions(tmp_path, logger=lambda _m: None)
    assert registry.has("echo_tool")
    assert registry.run("echo_tool", {"text": "hi"}, {"player": object()}) == "echo:hi"


def test_reserved_name_is_rejected(tmp_path):
    _write(tmp_path, "echo_tool.py", VALID)
    registry = discover_actions(tmp_path, reserved_names={"echo_tool"}, logger=lambda _m: None)
    assert not registry.has("echo_tool")


def test_file_without_tool_is_ignored(tmp_path):
    _write(tmp_path, "helper.py", "X = 1\n")
    registry = discover_actions(tmp_path, logger=lambda _m: None)
    assert registry.names() == set()


def test_invalid_parameters_schema_is_rejected(tmp_path):
    _write(tmp_path, "bad.py", '''
        TOOL = {"name": "bad", "description": "d",
                "parameters": {"type": "STRING"}, "handler": lambda parameters: "x"}
    ''')
    registry = discover_actions(tmp_path, logger=lambda _m: None)
    assert not registry.has("bad")


def test_handler_crash_returns_a_string(tmp_path):
    _write(tmp_path, "crash.py", '''
        TOOL = {"name": "crash", "description": "d",
                "parameters": {"type": "OBJECT", "properties": {}},
                "handler": lambda parameters: (_ for _ in ()).throw(RuntimeError("nope"))}
    ''')
    registry = discover_actions(tmp_path, logger=lambda _m: None)
    out = registry.run("crash", {})
    assert isinstance(out, str) and "nope" in out


def test_strip_meta_removes_only_bookkeeping_keys():
    decls = [{"name": "a", "tier": "core", "brief": "b", "description": "d"},
             {"name": "b", "description": "plain"}]
    out = strip_meta(decls)
    assert out[0] == {"name": "a", "description": "d"}
    assert out[1] is decls[1]
