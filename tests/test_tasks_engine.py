"""Task engine and store: checkpointing, completion, cancellation."""
from __future__ import annotations

import time

from core.tasks.engine import TaskEngine
from core.tasks.store import TaskStore, new_id


class Tools:
    has_web = False

    def declarations(self):
        return []

    def execute(self, name, args):
        return "ok"


def make_engine(tmp_path, ask=None, **kw):
    agents = tmp_path / "agents"
    agents.mkdir(exist_ok=True)
    return TaskEngine(
        root=tmp_path / "tasks",
        reports_dir=tmp_path / "reports",
        agents_dirs=[agents],
        notify=lambda *_a: None,
        tools_factory=lambda task, profile: Tools(),
        ask_fn=ask or (lambda system, turns, decls: {"text": "the answer", "calls": []}),
        log=lambda _m: None,
        autostart=kw.get("autostart", True),
        tick=0.02,
    )


def wait_for(engine, tid, statuses, timeout=5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        task = engine.get(tid)
        if task and task["status"] in statuses:
            return task
        time.sleep(0.02)
    return engine.get(tid)


def test_cancel_queued_task(tmp_path):
    engine = make_engine(tmp_path, autostart=False)
    task = engine.start("do something")
    assert engine.cancel(task["id"]) is True
    assert engine.get(task["id"])["status"] == "cancelled"


def test_task_runs_to_completion_and_writes_a_report(tmp_path):
    engine = make_engine(tmp_path)
    try:
        task = engine.start("summarise the notes")
        done = wait_for(engine, task["id"], {"done", "failed"})
        assert done["status"] == "done", done
        assert done["result"] == "the answer"
        assert done["report"] and (tmp_path / "reports").exists()
    finally:
        engine.shutdown()


def test_empty_task_is_rejected(tmp_path):
    engine = make_engine(tmp_path, autostart=False)
    try:
        engine.start("   ")
    except ValueError as exc:
        assert "empty" in str(exc)
    else:  # pragma: no cover
        raise AssertionError("an empty task must be refused")


def test_store_roundtrip_and_pruning(tmp_path):
    store = TaskStore(tmp_path / "tasks")
    tid = new_id()
    store.create({"id": tid, "status": "queued", "created": 1, "events": []})
    store.update(tid, status="done")
    assert store.get(tid)["status"] == "done"
    store.save_turns(tid, [{"role": "user", "text": "hi"}])
    assert store.load_turns(tid)[0]["text"] == "hi"
    store.mutate(tid, lambda t: t.setdefault("events", []).append({"kind": "x"}))
    assert store.get(tid)["events"][-1]["kind"] == "x"


def test_store_ignores_corrupt_files(tmp_path):
    root = tmp_path / "tasks"
    root.mkdir()
    (root / "t0001abc.json").write_text("{ broken", encoding="utf-8")
    store = TaskStore(root)
    assert store.all() == []
