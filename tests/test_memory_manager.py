"""Long-term memory: storage, recall, prompt budgeting and session summaries."""
from __future__ import annotations


def test_update_and_reload(isolated_memory):
    mm = isolated_memory
    mm.update_memory({"identity": {"name": "Ada"}})
    assert mm.load_memory()["identity"]["name"]["value"] == "Ada"


def test_empty_values_are_ignored(isolated_memory):
    mm = isolated_memory
    mm.update_memory({"identity": {"name": "Ada"}})
    mm.update_memory({"identity": {"name": "   "}})
    assert mm.load_memory()["identity"]["name"]["value"] == "Ada"


def test_long_values_are_truncated(isolated_memory):
    mm = isolated_memory
    mm.remember("essay", "x" * 1000)
    value = mm.load_memory()["notes"]["essay"]["value"]
    assert len(value) <= mm.MAX_VALUE_LENGTH + 1
    assert value.endswith("…")


def test_recall_finds_by_key_and_value(isolated_memory):
    mm = isolated_memory
    mm.remember("ayse_sister", "Ada's sister, lives in Izmir", "relationships")
    assert "Izmir" in mm.search_memory("sister")
    assert "ayse" in mm.search_memory("").lower()


def test_forget(isolated_memory):
    mm = isolated_memory
    mm.remember("temp", "value")
    assert "Forgotten" in mm.forget("temp")
    assert "Not found" in mm.forget("temp")


def test_prompt_keeps_identity_and_indexes_the_rest(isolated_memory):
    mm = isolated_memory
    mm.update_memory({"identity": {"name": "Ada"}})
    for i in range(40):
        mm.remember(f"pref_{i}", "a long preference " * 4, "preferences")
    mm.remember("ayse_sister", "Ada's sister", "relationships")
    prompt = mm.format_memory_for_prompt(mm.load_memory())
    assert "Name: Ada" in prompt
    assert "ALSO REMEMBERED" in prompt
    # the old fact that fell out of the core block is still discoverable
    assert "ayse sister" in prompt.lower()


def test_session_summary_pop_is_consuming(isolated_memory):
    mm = isolated_memory
    mm.save_session_summary("worked on the dashboard", language="en")
    entry = mm.pop_last_session()
    assert entry["summary"] == "worked on the dashboard"
    assert mm.pop_last_session() is None


def test_unknown_category_becomes_notes(isolated_memory):
    mm = isolated_memory
    mm.remember("k", "v", "nonsense")
    assert "k" in mm.load_memory()["notes"]
