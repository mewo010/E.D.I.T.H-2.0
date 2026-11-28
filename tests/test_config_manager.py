"""Config manager: atomic writes, merge-not-replace, and validation."""
from __future__ import annotations

import json


def test_save_and_load_key(isolated_config):
    cm = isolated_config
    cm.save_api_keys("  AIza-test-key-1234567890  ")
    assert cm.get_gemini_key() == "AIza-test-key-1234567890"
    assert cm.is_configured() is True


def test_saving_one_key_does_not_erase_others(isolated_config):
    cm = isolated_config
    cm.save_voice("Kore")
    cm.save_api_keys("AIza-test-key-1234567890")
    cm.save_assistant_config("EDITH", "Ada")
    assert cm.get_voice() == "Kore"
    assert cm.get_assistant_name() == "EDITH"
    assert cm.get_user_name() == "Ada"


def test_unknown_voice_falls_back(isolated_config):
    cm = isolated_config
    cm.save_voice("NotAVoice")
    assert cm.get_voice() == cm.DEFAULT_VOICE


def test_a_key_clears_local_only(isolated_config):
    cm = isolated_config
    cm.update_config(local_only=True)
    cm.save_api_keys("AIza-test-key-1234567890")
    assert "local_only" not in cm.load_api_keys()


def test_corrupt_config_is_preserved_not_overwritten(isolated_config):
    cm = isolated_config
    cm.CONFIG_FILE.write_text("{ this is not json", encoding="utf-8")
    cm.save_voice("Puck")
    broken = list(cm.CONFIG_DIR.glob("api_keys.json.broken-*"))
    assert broken, "the unreadable file should be set aside, never discarded"
    assert broken[0].read_text(encoding="utf-8") == "{ this is not json"


def test_update_config_merges(isolated_config):
    cm = isolated_config
    cm.update_config(a=1, b=2)
    cm.update_config(b=3)
    data = cm.load_api_keys()
    assert data == {"a": 1, "b": 3}


def test_plugin_config_is_per_namespace(isolated_config):
    cm = isolated_config
    cm.save_plugin_config("printer", {"host": "10.0.0.5"})
    cm.save_plugin_config("printer", {"port": 631})
    cm.save_plugin_config("other", {"host": "x"})
    assert cm.get_plugin_config("printer") == {"host": "10.0.0.5", "port": 631}
    assert cm.get_plugin_config("other") == {"host": "x"}
    assert cm.get_plugin_setting("printer", "missing", "fallback") == "fallback"


def test_save_providers_writes_everything_at_once(isolated_config):
    cm = isolated_config
    cm.save_providers(mode="pipeline", pipeline={"stt": "whisper@local"},
                      creds={"ollama@local": {"model": "llama3"}},
                      sidecar="ollama@local", coding="ollama@local")
    cm.save_provider_config("openai_compat@minimax", {"key": "k"})
    providers = cm.get_providers()
    assert providers["mode"] == "pipeline"
    assert providers["pipeline"]["stt"] == "whisper@local"
    assert providers["creds"]["ollama@local"]["model"] == "llama3"
    assert providers["creds"]["openai_compat@minimax"]["key"] == "k"
    assert cm.get_sidecar_provider() == "ollama@local"


def test_legacy_shared_provider_id_is_upgraded(isolated_config):
    cm = isolated_config
    cm.update_config(providers={
        "creds": {"openai_compat": {"catalog": "minimax", "key": "old"}},
        "pipeline": {"llm": "openai_compat"},
        "sidecar": "openai_compat",
    })
    providers = cm.get_providers()
    assert "openai_compat" not in providers["creds"]
    assert providers["creds"]["openai_compat@minimax"]["key"] == "old"
    assert providers["pipeline"]["llm"] == "openai_compat@minimax"
    assert providers["sidecar"] == "openai_compat@minimax"


def test_config_file_is_valid_json_on_disk(isolated_config):
    cm = isolated_config
    cm.save_api_keys("AIza-test-key-1234567890")
    json.loads(cm.CONFIG_FILE.read_text(encoding="utf-8"))  # must parse
