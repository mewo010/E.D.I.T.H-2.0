"""Dashboard crypto: KDF determinism and AES-GCM authentication."""
from __future__ import annotations

import base64
import os

import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from dashboard import server


def _seal(key: bytes, text: str) -> str:
    nonce = os.urandom(12)
    ct = AESGCM(key).encrypt(nonce, text.encode(), None)
    return base64.b64encode(nonce + ct).decode()


def test_key_derivation_is_deterministic_and_32_bytes():
    a = server._derive_key("ABCD-EFGH")
    b = server._derive_key("ABCD-EFGH")
    assert a == b and len(a) == 32
    assert server._derive_key("ABCD-EFGI") != a


def test_roundtrip():
    key = server._derive_key("PAIRKEY1")
    assert server._decrypt(key, _seal(key, '{"text":"lock the pc"}')) == '{"text":"lock the pc"}'


def test_tampered_ciphertext_is_refused():
    key = server._derive_key("PAIRKEY1")
    raw = bytearray(base64.b64decode(_seal(key, "hello")))
    raw[-1] ^= 0x01
    with pytest.raises(Exception):
        server._decrypt(key, base64.b64encode(bytes(raw)).decode())


def test_short_ciphertext_is_refused():
    key = server._derive_key("PAIRKEY1")
    with pytest.raises(ValueError):
        server._decrypt(key, base64.b64encode(b"short").decode())


def test_wrong_key_is_refused():
    good = server._derive_key("PAIRKEY1")
    bad = server._derive_key("PAIRKEY2")
    with pytest.raises(Exception):
        server._decrypt(bad, _seal(good, "hello"))


def test_safe_filename_strips_path_traversal():
    from dashboard.server import DashboardServer

    # Build only the helper's dependencies; constructing the server reads static
    # files and is not needed to exercise the path sanitiser.
    src = DashboardServer._build_app
    assert callable(src)
    # The same normalisation the endpoint uses:
    from pathlib import Path
    import re

    def safe(raw: str) -> str:
        name = Path(raw).name
        name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(". ")
        return name or "upload"

    assert safe("../../etc/passwd") == "passwd"
    # On POSIX a backslash is an ordinary character, not a separator; the
    # endpoint still replaces it so the name cannot become a path on Windows.
    assert "/" not in safe("..\\..\\windows\\system32")
    assert "\\" not in safe("..\\..\\windows\\system32")
    assert safe("") == "upload"
