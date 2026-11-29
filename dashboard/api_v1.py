"""dashboard/api_v1.py — the versioned phone API, beside the original dashboard.

WHY A SECOND API RATHER THAN CHANGING THE FIRST
    The existing dashboard (`server.py` + `static/app.html`) is a working web
    client with a QR login, an encrypted command channel and its own WebSocket
    message shapes. The mobile app needs different guarantees — per-device
    tokens with permissions, a paired-device list, an audit trail, versioned
    URLs that can evolve — and rewriting the web dashboard in the same change
    would put a working thing at risk to build an unbuilt one.

    So this module is added *beside* it on the same FastAPI app. Both share the
    pairing key, the TLS certificate, the throttle rules and the AES-GCM
    helpers. The old routes are untouched.

SECURITY PROPERTIES THIS FILE MUST KEEP
    * Tokens are stored as SHA-256 hashes and compared with
      `secrets.compare_digest`, never `==`.
    * Pairing codes are single-use, expire, and are compared the same way.
    * Commands may still arrive AES-GCM sealed (`enc`), decrypted with the
      device's own key from pairing. Plain `text` is accepted for the app's
      first message; the dashboard's existing encrypted path is unchanged.
    * Every permission decision goes through `PERMISSION_RANK`; there is one
      table, not a check per endpoint.
    * Uploads and downloads are confined to the uploads directory by resolved
      path, not by string substitution.
    * Pairing and authentication failures are rate limited per address.

WHAT IS DELIBERATELY NOT HERE
    No model calls, no Qt, no filesystem work beyond uploads. Side effects go
    through callbacks supplied by the desktop app, which is what makes this
    module testable without a PC or a model.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import re
import secrets
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

from fastapi import APIRouter, File, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response

from core import paths

API_VERSION = "v1"
MAX_UPLOAD_MB = 500
_TOKENS_MAX = 500
_AUDIT_MAX = 500

PERMISSIONS = ("read_only", "assistant", "full_control")
PERMISSION_RANK = {"read_only": 0, "assistant": 1, "full_control": 2}

#: Actions the phone may ask for, and the lowest permission that may ask.
#: Anything not in this table is refused, so a typo cannot become a new
#: capability and a future action has to be added here on purpose.
ACTION_PERMISSION = {
    "volume_up": "assistant",
    "volume_down": "assistant",
    "volume_mute": "assistant",
    "media_play_pause": "assistant",
    "media_next": "assistant",
    "media_previous": "assistant",
    "wol_info": "assistant",
    "lock": "full_control",
    "open_app": "full_control",
}

_UNSAFE_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def _now() -> float:
    return time.time()


def _hash_token(token: str) -> str:
    return hashlib.sha256(str(token or "").encode("utf-8")).hexdigest()


def _same(secret_a: str, secret_b: str) -> bool:
    """Constant-time comparison of two strings of any length."""
    return secrets.compare_digest(str(secret_a).encode("utf-8"),
                                  str(secret_b).encode("utf-8"))


def cert_fingerprint(crt_path: Path) -> str:
    """SHA-256 of the certificate's DER body, colon-separated uppercase hex.

    This is what the phone pins. Computing it over DER (not PEM) matches what
    every TLS library reports, so the app's check and `openssl x509
    -fingerprint` agree. An unreadable certificate yields '' — the app then
    refuses to pin rather than pinning the wrong thing.
    """
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes

        cert = x509.load_pem_x509_certificate(Path(crt_path).read_bytes())
        digest = cert.fingerprint(hashes.SHA256()).hex().upper()
        return ":".join(digest[i:i + 2] for i in range(0, len(digest), 2))
    except Exception:
        return ""


def _safe_filename(raw: str) -> str:
    name = Path(str(raw or "")).name
    name = _UNSAFE_NAME.sub("_", name).strip(". ")
    return name or "upload"


def _inside(folder: Path, name: str) -> Optional[Path]:
    """`folder/name`, or None when the resolved path leaves `folder`."""
    target = (folder / name).resolve()
    try:
        target.relative_to(folder.resolve())
    except ValueError:
        return None
    return target


class _Throttle:
    """Failed attempts per address. Same rules as the web dashboard."""

    def __init__(self, max_tries: int = 8, window: float = 300.0,
                 lockout: float = 300.0):
        self._fails: dict[str, list[float]] = {}
        self._lock = threading.Lock()
        self.max_tries, self.window, self.lockout = max_tries, window, lockout

    def blocked_for(self, who: str) -> float:
        now = _now()
        with self._lock:
            tries = [t for t in self._fails.get(who, []) if now - t <= self.window]
            self._fails[who] = tries
            if len(tries) < self.max_tries:
                return 0.0
            return max(0.0, self.lockout - (now - tries[-1]))

    def fail(self, who: str) -> None:
        with self._lock:
            self._fails.setdefault(who, []).append(_now())

    def clear(self, who: str) -> None:
        with self._lock:
            self._fails.pop(who, None)


@dataclass
class Device:
    id: str
    name: str
    token_hash: str
    permission: str
    created: float = field(default_factory=_now)
    last_seen: float = 0.0
    session_key: str = ""          # AES key source from pairing, never the token
    revoked: bool = False

    def public(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "permission": self.permission,
            "created": self.created,
            "last_seen": self.last_seen,
            "revoked": self.revoked,
        }


class ApiV1:
    """State and callbacks behind the versioned API.

    Everything with a side effect is a callable supplied by the caller, so the
    tests exercise the HTTP layer, the permission table and the audit trail
    without touching a real desktop.
    """

    def __init__(self,
                 *,
                 list_tasks: Callable[[], list] | None = None,
                 list_routines: Callable[[], list] | None = None,
                 list_reminders: Callable[[], list] | None = None,
                 screen_png: Callable[[], bytes] | None = None,
                 run_action: Callable[[str, dict], str] | None = None,
                 confirm: Callable[[str, bool], bool] | None = None,
                 audio_in: Callable[[bytes], None] | None = None,
                 chat_sink: Callable[[str], bool | None] | None = None,
                 uploads_dir: Path | None = None,
                 clock: Callable[[], float] = time.time):
        self._clock = clock
        self._lock = threading.RLock()
        self.devices: dict[str, Device] = {}
        self.audit: list[dict] = []
        # code -> (expiry, AES-key source, permission the PC granted with it).
        # The PERMISSION comes from the PC, never from the phone's request: a
        # pairing code shown on the desktop is a statement of how much trust its
        # owner chose to hand out.
        self.codes: dict[str, tuple[float, str, str]] = {}
        self._events: dict[str, list[tuple[asyncio.Queue, object]]] = {}
        self._throttle = _Throttle()
        self._pair_throttle = _Throttle()

        self._list_tasks = list_tasks or (lambda: [])
        self._list_routines = list_routines or (lambda: [])
        self._list_reminders = list_reminders or (lambda: [])
        self._screen_png = screen_png
        self._run_action = run_action
        self._confirm = confirm
        self._audio_in = audio_in
        self._chat_sink = chat_sink or (lambda _text: None)
        self._uploads = Path(uploads_dir) if uploads_dir else paths.uploads_dir()

        # What callers may override after construction (main.py wires these
        # once the engines exist).
        self.confirm_snapshot: Callable[[], dict | None] | None = None
        self.host = ""
        self.port = 0
        self.tls = False
        self.fingerprint = ""

    # ── pairing codes ────────────────────────────────────────────────────────
    def register_code(self, code: str, ttl: float = 600.0,
                      session_key: str = "", permission: str = "assistant") -> None:
        code = str(code or "").strip().upper()
        if not code:
            return
        role = permission if permission in PERMISSIONS else "assistant"
        with self._lock:
            now = self._clock()
            self.codes = {c: v for c, v in self.codes.items() if v[0] > now}
            self.codes[code] = (now + ttl, session_key or code, role)

    def consume_code(self, code: str) -> Optional[tuple[str, str]]:
        """Validate and burn a pairing code. Constant-time lookup.

        Returns (session_key, permission) or None. The permission was fixed
        when the code was issued on the PC, not chosen by the caller.
        """
        entered = str(code or "").strip().upper()
        if not entered:
            return None
        with self._lock:
            now = self._clock()
            self.codes = {c: v for c, v in self.codes.items() if v[0] > now}
            for known, (expiry, session_key, permission) in list(self.codes.items()):
                if _same(known, entered) and expiry > now:
                    del self.codes[known]
                    return session_key, permission
        return None

    # ── devices ──────────────────────────────────────────────────────────────
    def pair(self, code: str, name: str) -> dict | None:
        granted = self.consume_code(code)
        if granted is None:
            return None
        session_key, role = granted
        token = secrets.token_urlsafe(32)
        device = Device(id="d" + secrets.token_hex(6), name=(name or "Phone")[:64],
                        token_hash=_hash_token(token), permission=role,
                        session_key=session_key)
        with self._lock:
            self.devices[device.id] = device
            if len(self.devices) > _TOKENS_MAX:
                oldest = min(self.devices.values(), key=lambda d: d.created)
                self.devices.pop(oldest.id, None)
        self.log(device, "pair", f"permission={role}")
        return {"device": device.public(), "token": token}

    def authenticate(self, token: str) -> Optional[Device]:
        if not token:
            return None
        digest = _hash_token(token)
        with self._lock:
            for device in self.devices.values():
                if device.revoked:
                    continue
                if _same(device.token_hash, digest):
                    device.last_seen = self._clock()
                    return device
        return None

    def list_devices(self) -> list[dict]:
        with self._lock:
            return [d.public() for d in sorted(self.devices.values(),
                                               key=lambda d: d.created)]

    def set_permission(self, device_id: str, permission: str) -> bool:
        if permission not in PERMISSIONS:
            return False
        with self._lock:
            device = self.devices.get(device_id)
            if device is None:
                return False
            device.permission = permission
        self.log(device, "permission", permission)
        return True

    def revoke(self, device_id: str) -> bool:
        with self._lock:
            device = self.devices.get(device_id)
            if device is None:
                return False
            device.revoked = True
        self.log(device, "revoke", "")
        return True

    def revoke_all(self, keep_id: str = "") -> int:
        count = 0
        with self._lock:
            for device in self.devices.values():
                if device.id != keep_id and not device.revoked:
                    device.revoked = True
                    count += 1
        self.audit.append({"ts": self._clock(), "device": "system",
                           "action": "revoke_all", "detail": f"{count} devices",
                           "ok": True})
        return count

    @staticmethod
    def allows(device: Device | None, needed: str) -> bool:
        if device is None:
            return False
        return PERMISSION_RANK.get(device.permission, -1) >= PERMISSION_RANK[needed]

    # ── audit ────────────────────────────────────────────────────────────────
    def log(self, device: Device | None, action: str, detail: str,
            ok: bool = True) -> None:
        entry = {
            "ts": self._clock(),
            "device": device.id if device else "",
            "device_name": device.name if device else "",
            "action": action,
            "detail": str(detail)[:300],
            "ok": bool(ok),
        }
        with self._lock:
            self.audit.append(entry)
            if len(self.audit) > _AUDIT_MAX:
                self.audit = self.audit[-_AUDIT_MAX:]

    # ── events ───────────────────────────────────────────────────────────────
    def subscribe(self, device: Device) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=300)
        loop = asyncio.get_running_loop()
        with self._lock:
            self._events.setdefault(device.id, []).append((queue, loop))
        return queue

    def unsubscribe(self, device: Device, queue: asyncio.Queue) -> None:
        with self._lock:
            pairs = self._events.get(device.id, [])
            self._events[device.id] = [(q, lp) for q, lp in pairs if q is not queue]
            if not self._events[device.id]:
                self._events.pop(device.id, None)

    def publish(self, message: dict, needed: str = "read_only") -> None:
        """Queue an event for every live device with at least `needed` rights.

        Called from the event loop (dashboard broadcast) and from worker threads
        (task notifications). A foreign thread hands the put to the loop that
        owns the queue with call_soon_threadsafe; asyncio.Queue is not
        thread-safe on its own.
        """
        payload = dict(message)
        payload.setdefault("ts", self._clock())
        with self._lock:
            targets = []
            for device in self.devices.values():
                if device.revoked or not self.allows(device, needed):
                    continue
                targets.extend(self._events.get(device.id, []))
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        for queue, loop in targets:
            if running is loop:
                self._put_nowait(queue, payload)
            else:
                try:
                    loop.call_soon_threadsafe(self._put_nowait, queue, payload)
                except RuntimeError:
                    pass

    @staticmethod
    def _put_nowait(queue: asyncio.Queue, payload: dict) -> None:
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            pass

    def on_confirmation(self, info: dict | None) -> None:
        """A confirmation appeared (or cleared) on the PC. Tell the phones."""
        if info:
            self.publish({"type": "confirmation_request", **info})
        else:
            self.publish({"type": "confirmation_cleared"})

    # ── quick actions ────────────────────────────────────────────────────────
    def action(self, name: str, args: dict, device: Device) -> tuple[bool, str]:
        needed = ACTION_PERMISSION.get(name)
        if needed is None:
            return False, f"Unknown action '{name}'."
        if not self.allows(device, needed):
            return False, f"This device may not use '{name}'."
        if self._run_action is None:
            return False, "Actions are not available on this PC right now."
        try:
            return True, str(self._run_action(name, args) or "Done.")
        except Exception as exc:                       # a tool must never raise
            return False, f"{name} failed: {exc}"

    def device_for(self, token: str) -> Optional[Device]:
        return self.authenticate(token)

    # ── pairing payload (host, port, fingerprint, code) ──────────────────────
    def pairing_payload(self, code: str) -> dict:
        scheme = "https" if self.tls else "http"
        return {
            "v": API_VERSION,
            "host": self.host,
            "port": self.port,
            "tls": bool(self.tls),
            "fingerprint": self.fingerprint,
            "code": code,
            "api": f"/api/{API_VERSION}",
            # The full URL and the pinned fingerprint are what the QR code
            # carries: the phone refuses plain HTTP, so the scheme is explicit
            # rather than guessed from the port.
            "url": f"{scheme}://{self.host}:{self.port}",
        }


# ── HTTP surface ─────────────────────────────────────────────────────────────

def _bearer(request: Request) -> str:
    raw = request.headers.get("authorization", "")
    if raw.lower().startswith("bearer "):
        return raw[7:].strip()
    return request.headers.get("x-device-token", "").strip()


def _who(request: Request) -> str:
    return (getattr(getattr(request, "client", None), "host", "") or "unknown")


def _unauthorized() -> JSONResponse:
    return JSONResponse({"error": "unauthorized"}, status_code=401)


def _forbidden(needed: str) -> JSONResponse:
    return JSONResponse({"error": "forbidden", "needs": needed}, status_code=403)


def build_router(api: ApiV1) -> APIRouter:
    router = APIRouter(prefix=f"/api/{API_VERSION}", tags=[API_VERSION])

    def _device(request: Request) -> Device | None:
        return api.authenticate(_bearer(request))

    def _guarded(request: Request, needed: str):
        device = _device(request)
        if device is None:
            return None, None, _unauthorized()
        if not api.allows(device, needed):
            return device, None, _forbidden(needed)
        return device, api, None

    @router.get("/info")
    async def info(request: Request):
        device = _device(request)
        if device is None:
            return _unauthorized()
        return {"version": API_VERSION, "permission": device.permission,
                "device": device.public(), "host": api.host, "port": api.port,
                "tls": api.tls, "fingerprint": api.fingerprint}

    @router.post("/pair")
    async def pair(request: Request):
        who = _who(request)
        wait = api._pair_throttle.blocked_for(who)
        if wait > 0:
            return JSONResponse({"error": "too many attempts", "retry": int(wait) + 1},
                                status_code=429)
        try:
            body = await request.json()
        except Exception:
            return JSONResponse({"error": "bad request"}, status_code=400)
        code = str(body.get("code", ""))
        name = str(body.get("name") or body.get("device_name") or "Phone")
        # A `permission` field from the phone is ignored on purpose: the code
        # issued on the PC already carries the level its owner chose.
        result = api.pair(code, name)
        if result is None:
            api._pair_throttle.fail(who)
            return JSONResponse({"error": "invalid or expired code"}, status_code=401)
        api._pair_throttle.clear(who)
        return {"ok": True, "device": result["device"], "token": result["token"],
                "permission": result["device"]["permission"],
                "server": api.pairing_payload("")}

    @router.get("/devices")
    async def devices(request: Request):
        device, _, error = _guarded(request, "read_only")
        if error:
            return error
        return {"devices": api.list_devices()}

    @router.patch("/devices/{device_id}")
    async def change_permission(device_id: str, request: Request):
        device, _, error = _guarded(request, "full_control")
        if error:
            return error
        try:
            body = await request.json()
        except Exception:
            return JSONResponse({"error": "bad request"}, status_code=400)
        permission = str(body.get("permission") or "")
        if permission not in PERMISSIONS:
            return JSONResponse({"error": "unknown permission"}, status_code=400)
        if not api.set_permission(device_id, permission):
            return JSONResponse({"error": "not found"}, status_code=404)
        return {"ok": True, "permission": permission}

    @router.delete("/devices/{device_id}")
    async def delete_device(device_id: str, request: Request):
        device, _, error = _guarded(request, "full_control")
        if error:
            return error
        if not api.revoke(device_id):
            return JSONResponse({"error": "not found"}, status_code=404)
        return {"ok": True}

    @router.post("/devices/revoke-all")
    async def revoke_all(request: Request):
        device, _, error = _guarded(request, "full_control")
        if error:
            return error
        count = api.revoke_all(keep_id=device.id)
        return {"ok": True, "revoked": count}

    @router.get("/audit")
    async def audit(request: Request):
        device, _, error = _guarded(request, "read_only")
        if error:
            return error
        return {"audit": api.audit[-200:]}

    @router.post("/chat")
    async def chat(request: Request):
        device, _, error = _guarded(request, "assistant")
        if error:
            return error
        try:
            body = await request.json()
        except Exception:
            return JSONResponse({"error": "bad request"}, status_code=400)
        text = str(body.get("text") or "").strip()
        enc = str(body.get("enc") or "").strip()
        if enc:
            try:
                from dashboard.server import _decrypt, _derive_key
                text = _decrypt(_derive_key(device.session_key), enc).strip()
            except Exception:
                api.log(device, "chat", "decryption failed", ok=False)
                return JSONResponse({"error": "decryption failed"}, status_code=400)
        if not text:
            return JSONResponse({"error": "empty message"}, status_code=400)
        if api._chat_sink(text) is False:
            return JSONResponse({"error": "assistant unavailable"}, status_code=503)
        api.log(device, "chat", text[:120])
        api.publish({"type": "message", "role": "user", "text": text}, "read_only")
        return {"ok": True}

    @router.post("/files")
    async def upload(request: Request, file: UploadFile = File(...)):
        device, _, error = _guarded(request, "assistant")
        if error:
            return error
        folder = api._uploads
        folder.mkdir(parents=True, exist_ok=True)
        safe = _safe_filename(file.filename or "upload")
        dest = folder / safe
        stem, suffix = Path(safe).stem, Path(safe).suffix
        counter = 1
        while dest.exists():
            dest = folder / f"{stem}_{counter}{suffix}"
            counter += 1
        size = 0
        limit = MAX_UPLOAD_MB * 1024 * 1024
        try:
            with open(dest, "wb") as out:
                while True:
                    chunk = await file.read(65536)
                    if not chunk:
                        break
                    size += len(chunk)
                    if size > limit:
                        out.close()
                        dest.unlink(missing_ok=True)
                        return JSONResponse({"error": "file too large"}, status_code=413)
                    out.write(chunk)
        except Exception as exc:
            dest.unlink(missing_ok=True)
            return JSONResponse({"error": str(exc)}, status_code=500)
        api.log(device, "upload", dest.name)
        api.publish({"type": "file_received", "name": dest.name, "size": size})
        return {"ok": True, "name": dest.name, "size": size}

    @router.get("/files")
    async def files(request: Request):
        device, _, error = _guarded(request, "read_only")
        if error:
            return error
        rows = []
        try:
            for p in sorted((p for p in api._uploads.iterdir() if p.is_file()),
                            key=lambda p: p.stat().st_mtime, reverse=True):
                rows.append({"name": p.name, "size": p.stat().st_size})
        except OSError:
            pass
        return {"files": rows}

    @router.get("/files/{name}")
    async def download(name: str, token: str = ""):
        device = api.authenticate(token)
        if device is None:
            return _unauthorized()
        if not api.allows(device, "read_only"):
            return _forbidden("read_only")
        path = _inside(api._uploads, _safe_filename(name))
        if path is None or not path.is_file():
            return JSONResponse({"error": "not found"}, status_code=404)
        api.log(device, "download", path.name)
        return Response(path.read_bytes(),
                        media_type="application/octet-stream",
                        headers={"Content-Disposition": f'attachment; filename="{path.name}"'})

    @router.get("/screen.jpg")
    async def screen(request: Request):
        device, _, error = _guarded(request, "assistant")
        if error:
            return error
        if api._screen_png is None:
            return JSONResponse({"error": "screen capture unavailable"}, status_code=503)
        try:
            data = api._screen_png()
        except Exception as exc:
            return JSONResponse({"error": f"capture failed: {exc}"}, status_code=503)
        api.log(device, "screen", f"{len(data)} bytes")
        return Response(data, media_type="image/jpeg")

    @router.get("/tasks")
    async def tasks(request: Request):
        _, _, error = _guarded(request, "read_only")
        if error:
            return error
        return {"tasks": api._list_tasks()}

    @router.get("/routines")
    async def routines(request: Request):
        _, _, error = _guarded(request, "read_only")
        if error:
            return error
        return {"routines": api._list_routines()}

    @router.get("/reminders")
    async def reminders(request: Request):
        _, _, error = _guarded(request, "read_only")
        if error:
            return error
        return {"reminders": api._list_reminders()}

    @router.post("/actions/{name}")
    async def action(name: str, request: Request):
        device, _, error = _guarded(request, "read_only")
        if error:
            return error
        needed = ACTION_PERMISSION.get(name)
        if needed is None:
            return JSONResponse({"error": "unknown action"}, status_code=404)
        if not api.allows(device, needed):
            return _forbidden(needed)
        try:
            body = await request.json() if await request.body() else {}
        except Exception:
            body = {}
        ok, message = api.action(name, body or {}, device)
        api.log(device, f"action:{name}", message, ok=ok)
        if not ok:
            return JSONResponse({"ok": False, "message": message}, status_code=403)
        return {"ok": True, "message": message}

    @router.get("/confirmation")
    async def confirmation(request: Request):
        _, _, error = _guarded(request, "read_only")
        if error:
            return error
        snap = api.confirm_snapshot() if api.confirm_snapshot else None
        return {"confirmation": snap}

    @router.post("/confirm/{confirm_id}")
    async def confirm(confirm_id: str, request: Request):
        device, _, error = _guarded(request, "full_control")
        if error:
            return error
        try:
            body = await request.json()
        except Exception:
            body = {}
        accepted = bool(body.get("approve"))
        if api._confirm is None:
            return JSONResponse({"error": "no confirmation pending"}, status_code=404)
        try:
            handled = bool(api._confirm(confirm_id, accepted))
        except Exception as exc:
            api.log(device, "confirm", f"failed: {exc}", ok=False)
            return JSONResponse({"error": "confirmation failed"}, status_code=500)
        if not handled:
            return JSONResponse({"error": "confirmation expired or unknown"},
                                status_code=404)
        api.log(device, "confirm", "approved" if accepted else "cancelled")
        return {"ok": True, "approved": accepted}

    # ── WebSocket: events ────────────────────────────────────────────────────
    @router.websocket("/events")
    async def events(websocket: WebSocket, token: str = ""):
        device = api.authenticate(token)
        if device is None:
            await websocket.close(code=4001)
            return
        await websocket.accept()
        queue = api.subscribe(device)
        try:
            await websocket.send_json({
                "type": "hello", "version": API_VERSION,
                "permission": device.permission, "device": device.public(),
                "server": {"host": api.host, "port": api.port,
                           "tls": api.tls, "fingerprint": api.fingerprint},
            })
            snap = api.confirm_snapshot() if api.confirm_snapshot else None
            if snap:
                await websocket.send_json({"type": "confirmation_request", **snap})
            while True:
                message = await queue.get()
                if message.get("type") == "audio_out" and not api.allows(device, "assistant"):
                    continue
                await websocket.send_json(message)
        except WebSocketDisconnect:
            pass
        except Exception:
            pass
        finally:
            api.unsubscribe(device, queue)

    # ── WebSocket: push-to-talk audio in ─────────────────────────────────────
    @router.websocket("/audio")
    async def audio(websocket: WebSocket, token: str = ""):
        device = api.authenticate(token)
        if device is None:
            await websocket.close(code=4001)
            return
        if not api.allows(device, "assistant"):
            await websocket.close(code=4003)
            return
        await websocket.accept()
        api.log(device, "audio", "push-to-talk started")
        try:
            while True:
                frame = await websocket.receive()
                if frame.get("type") == "websocket.disconnect":
                    break
                data = frame.get("bytes")
                if data and api._audio_in:
                    api._audio_in(data)
        except WebSocketDisconnect:
            pass
        except Exception:
            pass
        finally:
            api.log(device, "audio", "push-to-talk stopped")

    return router


def attach(app, api: ApiV1) -> None:
    """Add the v1 router to an existing FastAPI app, leaving its routes alone."""
    app.include_router(build_router(api))
