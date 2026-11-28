"""The versioned phone API: pairing, auth, permissions, audit, WS and files."""
from __future__ import annotations

import base64

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from dashboard import api_v1
from dashboard.api_v1 import ApiV1, attach, cert_fingerprint


@pytest.fixture()
def clock():
    return [1_000_000.0]


@pytest.fixture()
def state(tmp_path, clock):
    audio: list[bytes] = []
    actions: list[tuple[str, dict]] = []

    def confirm(rid: str, accepted: bool) -> bool:
        return rid == "good"

    api = ApiV1(
        uploads_dir=tmp_path / "uploads",
        screen_png=lambda: b"\xff\xd8fake-jpeg",
        run_action=lambda name, args: actions.append((name, args)) or f"ran {name}",
        confirm=confirm,
        audio_in=audio.append,
        clock=lambda: clock[0],
        list_tasks=lambda: [{"id": "t1", "status": "done"}],
        list_routines=lambda: [{"id": "r1", "kind": "say"}],
        list_reminders=lambda: [{"id": "r1"}],
    )
    api.host = "192.168.1.5"
    api.port = 8001
    api.tls = True
    api.fingerprint = "AA:BB:CC"
    api._audio = audio
    api._actions = actions
    return api


@pytest.fixture()
def client(state):
    app = FastAPI()
    attach(app, state)
    return TestClient(app)


def pair(client, state, permission="assistant", code="CODE1234", name="Test Phone"):
    state.register_code(code, permission=permission)
    response = client.post("/api/v1/pair", json={"code": code, "name": name})
    assert response.status_code == 200, response.text
    body = response.json()
    return body["token"], body["device"]


def auth(token):
    return {"Authorization": f"Bearer {token}"}


# ── pairing ──────────────────────────────────────────────────────────────

def test_pair_returns_device_and_token(client, state):
    token, device = pair(client, state)
    assert token and device["permission"] == "assistant"
    assert device["name"] == "Test Phone"
    assert state.authenticate(token) is not None


def test_pair_code_is_single_use(client, state):
    state.register_code("ONCE1234")
    first = client.post("/api/v1/pair", json={"code": "ONCE1234", "name": "A"})
    second = client.post("/api/v1/pair", json={"code": "ONCE1234", "name": "B"})
    assert first.status_code == 200
    assert second.status_code == 401


def test_pair_rejects_unknown_code(client):
    assert client.post("/api/v1/pair", json={"code": "NOPE"}).status_code == 401


def test_expired_code_is_refused(client, state, clock):
    state.register_code("OLD12345", ttl=10)
    clock[0] += 11
    assert client.post("/api/v1/pair", json={"code": "OLD12345"}).status_code == 401


def test_phone_cannot_choose_its_own_permission(client, state):
    state.register_code("CODE9999", permission="assistant")
    body = client.post("/api/v1/pair",
                       json={"code": "CODE9999", "name": "X",
                             "permission": "full_control"}).json()
    assert body["device"]["permission"] == "assistant"


def test_pairing_code_can_grant_full_control(client, state):
    _token, device = pair(client, state, permission="full_control", code="FULL1234")
    assert device["permission"] == "full_control"


# ── authentication ───────────────────────────────────────────────────────

def test_endpoints_require_a_token(client):
    assert client.get("/api/v1/devices").status_code == 401
    assert client.get("/api/v1/devices", headers=auth("nonsense")).status_code == 401
    assert client.get("/api/v1/audit").status_code == 401
    assert client.post("/api/v1/chat", json={"text": "hi"}).status_code == 401


def test_info(client, state):
    token, _ = pair(client, state)
    body = client.get("/api/v1/info", headers=auth(token)).json()
    assert body["version"] == "v1"
    assert body["host"] == "192.168.1.5"
    assert body["fingerprint"] == "AA:BB:CC"


# ── permission levels ────────────────────────────────────────────────────

def test_read_only_can_read_but_not_chat(client, state):
    token, _ = pair(client, state, permission="read_only", code="RO123456")
    assert client.get("/api/v1/devices", headers=auth(token)).status_code == 200
    assert client.get("/api/v1/screen.jpg", headers=auth(token)).status_code == 403
    assert client.post("/api/v1/chat", json={"text": "hi"},
                       headers=auth(token)).status_code == 403


def test_assistant_can_chat_and_read_screen(client, state):
    token, _ = pair(client, state, permission="assistant", code="AS123456")
    assert client.post("/api/v1/chat", json={"text": "hello"},
                       headers=auth(token)).status_code == 200
    screen = client.get("/api/v1/screen.jpg", headers=auth(token))
    assert screen.status_code == 200
    assert screen.headers["content-type"] == "image/jpeg"
    assert screen.content.startswith(b"\xff\xd8")


def test_assistant_cannot_lock_or_open_apps(client, state):
    token, _ = pair(client, state, permission="assistant", code="AS654321")
    assert client.post("/api/v1/actions/lock", headers=auth(token)).status_code == 403
    assert client.post("/api/v1/actions/open_app", json={"app": "notepad"},
                       headers=auth(token)).status_code == 403


def test_full_control_can_lock_and_open_apps(client, state):
    token, _ = pair(client, state, permission="full_control", code="FC123456")
    assert client.post("/api/v1/actions/lock", headers=auth(token)).status_code == 200
    assert client.post("/api/v1/actions/open_app", json={"app": "notepad"},
                       headers=auth(token)).status_code == 200
    assert ("lock", {}) in state._actions


def test_volume_is_allowed_for_assistant(client, state):
    token, _ = pair(client, state, permission="assistant", code="VOL12345")
    response = client.post("/api/v1/actions/volume_up", json={"step": 5},
                           headers=auth(token))
    assert response.status_code == 200
    assert ("volume_up", {"step": 5}) in state._actions


def test_unknown_action_is_404(client, state):
    token, _ = pair(client, state, permission="full_control", code="UNK12345")
    assert client.post("/api/v1/actions/format_disk",
                       headers=auth(token)).status_code == 404


def test_assistant_cannot_change_permissions(client, state):
    assistant, _ = pair(client, state, permission="assistant", code="AA123456")
    _full, full_device = pair(client, state, permission="full_control", code="FF123456")
    response = client.patch(f"/api/v1/devices/{full_device['id']}",
                            json={"permission": "read_only"}, headers=auth(assistant))
    assert response.status_code == 403


def test_full_control_can_downgrade_another_device(client, state):
    full, _ = pair(client, state, permission="full_control", code="F1123456")
    _other, other = pair(client, state, permission="assistant", code="O1123456")
    response = client.patch(f"/api/v1/devices/{other['id']}",
                            json={"permission": "read_only"}, headers=auth(full))
    assert response.status_code == 200
    assert state.authenticate(_other).permission == "read_only"


# ── devices and revocation ───────────────────────────────────────────────

def test_revoke_device_ends_its_token(client, state):
    full, _ = pair(client, state, permission="full_control", code="REV11111")
    other_token, other = pair(client, state, permission="assistant", code="REV22222")
    assert client.delete(f"/api/v1/devices/{other['id']}",
                         headers=auth(full)).status_code == 200
    assert client.get("/api/v1/info", headers=auth(other_token)).status_code == 401


def test_revoke_all_keeps_the_caller(client, state):
    full, _ = pair(client, state, permission="full_control", code="ALL11111")
    other, _ = pair(client, state, permission="assistant", code="ALL22222")
    body = client.post("/api/v1/devices/revoke-all", headers=auth(full)).json()
    assert body["revoked"] >= 1
    assert client.get("/api/v1/info", headers=auth(other)).status_code == 401
    assert client.get("/api/v1/info", headers=auth(full)).status_code == 200


def test_devices_list_marks_revoked(client, state):
    full, _ = pair(client, state, permission="full_control", code="LST11111")
    _t, other = pair(client, state, permission="assistant", code="LST22222")
    client.delete(f"/api/v1/devices/{other['id']}", headers=auth(full))
    rows = client.get("/api/v1/devices", headers=auth(full)).json()["devices"]
    assert next(r for r in rows if r["id"] == other["id"])["revoked"] is True


# ── audit ────────────────────────────────────────────────────────────────

def test_audit_records_actions(client, state):
    token, _ = pair(client, state, permission="full_control", code="AUD12345")
    client.post("/api/v1/chat", json={"text": "open the notes"}, headers=auth(token))
    client.post("/api/v1/actions/volume_up", headers=auth(token))
    actions = [row["action"] for row in
               client.get("/api/v1/audit", headers=auth(token)).json()["audit"]]
    assert "pair" in actions
    assert "chat" in actions
    assert "action:volume_up" in actions


# ── encrypted chat ───────────────────────────────────────────────────────

def test_encrypted_chat_uses_the_pairing_key(client, state):
    from dashboard.server import _derive_key, _decrypt  # noqa: F401 — roundtrip check
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    import os

    state.register_code("ENC12345")
    body = client.post("/api/v1/pair", json={"code": "ENC12345"}).json()
    key = _derive_key("ENC12345")
    nonce = os.urandom(12)
    sealed = base64.b64encode(
        nonce + AESGCM(key).encrypt(nonce, b"turn the lights off", None)).decode()
    response = client.post("/api/v1/chat", json={"enc": sealed},
                           headers=auth(body["token"]))
    assert response.status_code == 200


def test_chat_rejects_undecryptable_payload(client, state):
    token, _ = pair(client, state, permission="assistant", code="BAD12345")
    response = client.post("/api/v1/chat",
                           json={"enc": base64.b64encode(b"not-a-ciphertext").decode()},
                           headers=auth(token))
    assert response.status_code == 400


def test_empty_chat_is_rejected(client, state):
    token, _ = pair(client, state, permission="assistant", code="EMP12345")
    assert client.post("/api/v1/chat", json={"text": "  "},
                       headers=auth(token)).status_code == 400


# ── files ────────────────────────────────────────────────────────────────

def test_upload_list_download(client, state):
    token, _ = pair(client, state, permission="assistant", code="FIL12345")
    up = client.post("/api/v1/files", files={"file": ("notes.txt", b"hello")},
                     headers=auth(token))
    assert up.status_code == 200
    assert up.json()["name"] == "notes.txt"

    rows = client.get("/api/v1/files", headers=auth(token)).json()["files"]
    assert rows[0]["name"] == "notes.txt"

    down = client.get(f"/api/v1/files/notes.txt?token={token}")
    assert down.status_code == 200 and down.content == b"hello"


def test_upload_name_cannot_escape_the_uploads_folder(client, state):
    token, _ = pair(client, state, permission="assistant", code="ESC12345")
    client.post("/api/v1/files",
                files={"file": ("../../evil.txt", b"x")}, headers=auth(token))
    saved = list((state._uploads).glob("*.txt"))
    assert saved and saved[0].parent == state._uploads
    assert saved[0].name == "evil.txt"


def test_download_traversal_is_refused(client, state):
    token, _ = pair(client, state, permission="read_only", code="TRV12345")
    response = client.get(f"/api/v1/files/%2E%2E?token={token}")
    assert response.status_code == 404


def test_download_requires_a_token(client, state):
    assert client.get("/api/v1/files/notes.txt").status_code == 401


# ── tasks / routines / reminders ─────────────────────────────────────────

def test_lists_are_served_to_read_only(client, state):
    token, _ = pair(client, state, permission="read_only", code="TSK12345")
    assert client.get("/api/v1/tasks", headers=auth(token)).json()["tasks"][0]["id"] == "t1"
    assert client.get("/api/v1/routines", headers=auth(token)).json()["routines"][0]["id"] == "r1"
    assert client.get("/api/v1/reminders", headers=auth(token)).json()["reminders"]


# ── confirmations ────────────────────────────────────────────────────────

def test_confirmation_snapshot_and_approval(client, state):
    full, _ = pair(client, state, permission="full_control", code="CNF12345")
    state.confirm_snapshot = lambda: {"id": "good", "title": "Shut down?"}
    snap = client.get("/api/v1/confirmation", headers=auth(full)).json()
    assert snap["confirmation"]["id"] == "good"
    ok = client.post("/api/v1/confirm/good", json={"approve": True}, headers=auth(full))
    assert ok.status_code == 200 and ok.json()["approved"] is True


def test_stale_confirmation_id_is_refused(client, state):
    full, _ = pair(client, state, permission="full_control", code="CNF22222")
    response = client.post("/api/v1/confirm/other", json={"approve": True},
                           headers=auth(full))
    assert response.status_code == 404


def test_assistant_cannot_confirm_dangerous_actions(client, state):
    assistant, _ = pair(client, state, permission="assistant", code="CNF33333")
    assert client.post("/api/v1/confirm/good", json={"approve": True},
                       headers=auth(assistant)).status_code == 403


# ── WebSockets ───────────────────────────────────────────────────────────

def test_event_stream_says_hello_and_relays_events(client, state):
    token, _ = pair(client, state)
    with client.websocket_connect(f"/api/v1/events?token={token}") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "hello"
        assert hello["permission"] == "assistant"
        state.publish({"type": "status", "state": "thinking"})
        event = ws.receive_json()
        assert event["type"] == "status" and event["state"] == "thinking"


def test_event_stream_rejects_a_revoked_device(client, state):
    full, _ = pair(client, state, permission="full_control", code="WSS11111")
    other, other_device = pair(client, state, permission="assistant", code="WSS22222")
    client.delete(f"/api/v1/devices/{other_device['id']}", headers=auth(full))
    with pytest.raises(Exception):
        with client.websocket_connect(f"/api/v1/events?token={other}") as ws:
            ws.receive_json()


def test_audio_requires_assistant_and_reaches_the_pc(client, state):
    read_only, _ = pair(client, state, permission="read_only", code="AUD11111")
    with pytest.raises(Exception):
        with client.websocket_connect(f"/api/v1/audio?token={read_only}") as ws:
            ws.send_bytes(b"x")

    token, _ = pair(client, state, permission="assistant", code="AUD22222")
    with client.websocket_connect(f"/api/v1/audio?token={token}") as ws:
        ws.send_bytes(b"\x01\x02")
    assert b"\x01\x02" in state._audio


def test_audio_out_is_not_sent_to_read_only(client, state):
    token, _ = pair(client, state, permission="read_only", code="AOUT1111")
    with client.websocket_connect(f"/api/v1/events?token={token}") as ws:
        ws.receive_json()  # hello
        state.publish({"type": "audio_out", "data": "AAA"}, needed="assistant")
        state.publish({"type": "status", "state": "idle"})
        assert ws.receive_json()["type"] == "status"


# ── certificate fingerprint ──────────────────────────────────────────────

def test_cert_fingerprint_is_sha256_of_der(tmp_path):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test")])
    import datetime
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(1)
            .not_valid_before(datetime.datetime(2020, 1, 1))
            .not_valid_after(datetime.datetime(2030, 1, 1))
            .sign(key, hashes.SHA256()))
    path = tmp_path / "test.crt"
    path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))

    expected = ":".join(f"{b:02X}" for b in cert.fingerprint(hashes.SHA256()))
    assert cert_fingerprint(path) == expected
    assert cert_fingerprint(tmp_path / "missing.crt") == ""


def test_permission_ranking():
    assert ApiV1.allows(api_v1.Device("d", "n", "h", "full_control"), "assistant")
    assert not ApiV1.allows(api_v1.Device("d", "n", "h", "read_only"), "assistant")
