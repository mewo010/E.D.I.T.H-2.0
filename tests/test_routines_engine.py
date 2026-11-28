"""Routine engine: scheduling, quiet hours, grace windows and delivery."""
from __future__ import annotations

from datetime import datetime

import pytest

from core.routines.engine import RoutineEngine


class Host:
    def __init__(self, ready=True, idle=0.0):
        self._ready = ready
        self._idle = idle
        self.said: list[str] = []
        self.prompted: list[str] = []
        self.tasks: list[tuple] = []
        self.builtins: list[tuple] = []
        self.logs: list[str] = []

    def ready(self):
        return self._ready

    def idle_seconds(self):
        return self._idle

    def say(self, text):
        self.said.append(text)

    def prompt(self, text):
        self.prompted.append(text)

    def start_task(self, text, agent, minutes, deliver):
        self.tasks.append((text, agent, minutes, deliver))

    def builtin(self, name, options):
        self.builtins.append((name, options))

    def log(self, text):
        self.logs.append(text)


def make_engine(tmp_path, host, now=1_000_000.0):
    return RoutineEngine(tmp_path / "routines.json", host, clock=lambda: now,
                         mono=lambda: now, autostart=False, log=lambda _m: None)


def test_startup_routine_fires_once(tmp_path):
    host = Host(ready=True)
    engine = make_engine(tmp_path, host)
    engine.add("hello", "say", text="Good morning", trigger={"type": "startup"})
    engine.session_started(awake=True)
    engine.tick()
    engine.tick()
    assert host.said == ["Good morning"]


def test_startup_is_skipped_when_wake_word_mode_is_asleep(tmp_path):
    host = Host(ready=True)
    engine = make_engine(tmp_path, host)
    engine.add("hello", "say", text="Good morning", trigger={"type": "startup"})
    engine.session_started(awake=False)
    engine.tick()
    assert host.said == []


def test_idle_routine_waits_for_quiet(tmp_path):
    host = Host(ready=True, idle=60)
    engine = make_engine(tmp_path, host)
    engine.add("checkin", "prompt", text="anything to report?", trigger={"type": "idle", "minutes": 5, "cooldown": 10})
    engine.tick()
    assert host.prompted == []
    host._idle = 301
    engine.tick()
    assert host.prompted


def test_quiet_hours_wrap_midnight(tmp_path):
    engine = make_engine(tmp_path, Host())
    engine.set_quiet_hours("23:00-07:00")
    assert engine.in_quiet(datetime(2026, 1, 1, 23, 30))
    assert engine.in_quiet(datetime(2026, 1, 1, 2, 0))
    assert not engine.in_quiet(datetime(2026, 1, 1, 12, 0))


def test_time_routine_late_beyond_grace_is_skipped_not_spoken(tmp_path):
    now = 1_000_000.0
    host = Host()
    engine = make_engine(tmp_path, host, now=now)
    r = engine.add("late", "say", text="too late",
                   trigger={"type": "time", "rule": {"type": "weekly", "time": "23:59"}})
    engine._doc["routines"][0]["next_ts"] = now - engine.grace({"kind": "say"}) - 60
    engine._advance = lambda rid, dt, note="": host.logs.append(note)  # observe the skip
    engine.tick()
    assert host.said == []
    assert "missed by" in host.logs[0]
    assert engine.get(r["id"]) is not None


def test_system_routine_cannot_be_deleted(tmp_path):
    engine = make_engine(tmp_path, Host())
    r = engine.add("brief", "builtin", builtin="morning", system=True,
               trigger={"type": "startup"})
    with pytest.raises(ValueError):
        engine.remove(r["id"])
    assert engine.update(r["id"], enabled=False)["enabled"] is False


def test_add_rejects_unknown_kind(tmp_path):
    engine = make_engine(tmp_path, Host())
    with pytest.raises(ValueError):
        engine.add("x", "teleport", text="x")


def test_failure_is_recorded_not_raised(tmp_path):
    class Broken(Host):
        def say(self, text):
            raise RuntimeError("no speaker")

    host = Broken()
    engine = make_engine(tmp_path, host)
    r = engine.add("hello", "say", text="hi", trigger={"type": "startup"})
    assert "failed" in engine.run_now(r["id"])
    assert "failed" in engine.get(r["id"])["last_result"]
