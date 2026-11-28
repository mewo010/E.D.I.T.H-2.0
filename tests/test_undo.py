"""Undo stack: LIFO order, depth cap, failure handling and thread safety."""
from __future__ import annotations

import threading

from core import undo


def setup_function():
    undo.clear()


def test_push_and_undo_lifo():
    order = []
    undo.push_undo("first", lambda: order.append("first") or "first done")
    undo.push_undo("second", lambda: order.append("second") or "second done")
    assert undo.peek() == "second"
    assert "second done" in undo.undo_last()
    assert "first done" in undo.undo_last()
    assert order == ["second", "first"]
    assert undo.can_undo() is False


def test_depth_is_capped():
    for i in range(undo.MAX_DEPTH + 5):
        undo.push_undo(f"op{i}", lambda: "")
    assert len(undo.history()) == undo.MAX_DEPTH
    assert undo.history()[0] == f"op{undo.MAX_DEPTH + 4}"


def test_failing_undo_is_reported_not_raised():
    def boom():
        raise RuntimeError("already gone")

    undo.push_undo("delete file", boom)
    result = undo.undo_last()
    assert "could not undo" in result.lower()
    assert undo.can_undo() is False  # popped before running


def test_empty_undo():
    assert "nothing to undo" in undo.undo_last().lower()


def test_concurrent_pushes_are_safe():
    def worker(n):
        for i in range(50):
            undo.push_undo(f"{n}-{i}", lambda: "")

    threads = [threading.Thread(target=worker, args=(n,)) for n in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(undo.history()) == undo.MAX_DEPTH
