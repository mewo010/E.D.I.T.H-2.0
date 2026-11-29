"""Confirmation gate: the phone as a second surface, with a stable id."""
from __future__ import annotations

import time

import pytest

from core import confirm


@pytest.fixture(autouse=True)
def clean():
    confirm.resolve(False)
    confirm.bind(show=lambda *_: None, hide=lambda: None, log=lambda *_: None)
    yield
    confirm.resolve(False)


def test_request_publishes_an_id_to_the_phone():
    seen = []
    confirm.bind_remote(seen.append)
    result = confirm.request("shutdown", "Shut down?", "This cannot be undone.",
                             run=lambda: "done")
    assert "CONFIRMATION_PENDING" in result
    assert seen and seen[0]["title"] == "Shut down?"
    assert seen[0]["id"]
    assert confirm.pending_info()["id"] == seen[0]["id"]


def test_wrong_id_does_not_resolve():
    confirm.bind_remote(lambda _info: None)
    confirm.request("shutdown", "Shut down?", "", run=lambda: "done")
    assert confirm.resolve_id("not-the-id", True) is False
    assert confirm.pending_info() is not None


def test_right_id_runs_the_work_and_clears_the_phone():
    seen = []
    confirm.bind_remote(seen.append)
    ran = []
    confirm.request("delete", "Delete files?", "", run=lambda: ran.append(1) or "x")
    confirm_id = confirm.pending_info()["id"]
    assert confirm.resolve_id(confirm_id, True) is True
    deadline = time.time() + 2
    while not ran and time.time() < deadline:
        time.sleep(0.01)
    assert ran == [1]
    assert seen[-1] is None
    assert confirm.pending_info() is None


def test_cancel_does_not_run_the_work():
    ran = []
    confirm.request("delete", "Delete?", "", run=lambda: ran.append(1) or "x")
    confirm_id = confirm.pending_info()["id"]
    confirm.resolve_id(confirm_id, False)
    time.sleep(0.05)
    assert ran == []


def test_expired_confirmation_reports_no_pending(monkeypatch):
    # A negative timeout rather than 0.0: on Windows the clock resolves to
    # ~15 ms, so `now` and the deadline are the SAME value at zero length and
    # only `>=` (which core/confirm.py uses) can tell them apart. -1.0 puts the
    # deadline unambiguously in the past on every platform.
    monkeypatch.setattr(confirm, "TIMEOUT_SECONDS", -1.0)
    confirm.request("x", "X", "", run=lambda: "x")
    assert confirm.pending_info() is None
    assert confirm.resolve_id("whatever", True) is False
