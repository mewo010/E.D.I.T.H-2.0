"""Diagnostics: secret redaction and the shape of the support bundle."""
from __future__ import annotations

import json
import zipfile

from core import diagnostics


def test_redact_hides_secret_fields_recursively():
    data = {
        "gemini_api_key": "AIza" + "x" * 30,
        "providers": {"creds": {"openai@x": {"key": "sk-" + "y" * 24,
                                             "model": "gpt"}}},
        "plugins_enabled": {"greet": True, "count_tokens_used": 5},
    }
    out = diagnostics.redact(data)
    assert out["gemini_api_key"] == "[REDACTED]"
    assert out["providers"]["creds"]["openai@x"]["key"] == "[REDACTED]"
    assert out["providers"]["creds"]["openai@x"]["model"] == "gpt"
    # a harmless boolean survives; only secret-shaped keys are touched
    assert out["plugins_enabled"]["greet"] is True


def test_redact_scans_free_text_values():
    out = diagnostics.redact({"note": "my key is AIza" + "a" * 30})
    assert "AIza" not in out["note"]
    assert "[REDACTED]" in out["note"]


def test_redact_text_scrubs_log_lines():
    line = "Authorization: Bearer abcdefghijklmnopqrstuvwxyz"
    assert "abcdefghijklmnop" not in diagnostics.redact_text(line)


def test_export_contains_report_and_redacted_config(tmp_path, monkeypatch):
    data = tmp_path / "data"
    monkeypatch.setenv("EDITH_DATA_DIR", str(data))
    (data / "config").mkdir(parents=True)
    (data / "logs").mkdir()
    (data / "config" / "api_keys.json").write_text(
        json.dumps({"gemini_api_key": "AIza" + "z" * 30, "voice_name": "Kore"}),
        encoding="utf-8")
    (data / "logs" / "edith.log").write_text(
        "startup ok\nkey=AIza" + "q" * 30 + "\n", encoding="utf-8")

    out = diagnostics.export_diagnostics(tmp_path / "bundle")
    assert out.exists()
    with zipfile.ZipFile(out) as zf:
        names = set(zf.namelist())
        assert "diagnostics.txt" in names
        assert "config-redacted.json" in names
        assert "logs/edith.log" in names
        cfg = zf.read("config-redacted.json").decode()
        assert "AIza" not in cfg
        assert "Kore" in cfg
        log = zf.read("logs/edith.log").decode()
        assert "AIza" not in log
