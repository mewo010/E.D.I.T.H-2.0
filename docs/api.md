# Phone API — `/api/v1`

A versioned API for the mobile app, served by the same FastAPI app as the web
dashboard. The original routes (`/login`, `/api/command`, `/ws`, …) are
unchanged and still work; `/api/v1` is additive.

Base URL: `http(s)://<host>:<port>/api/v1` — `8001` when HTTPS is enabled,
`8000` otherwise. The port and certificate fingerprint are in the pairing QR.

## Pairing

1. On the PC, **SETUP → REMOTE CONTROL** issues an 8-character one-time code
   (10 minutes) and shows a QR encoding:

   ```
   edith://pair?host=<ip>&port=<port>&tls=<0|1>&fp=<SHA256 fingerprint>&code=<code>
   ```

2. The app calls `POST /pair` with the code. The **PC decides the permission
   level** carried by that code; a `permission` field from the phone is ignored.
3. The response contains a device token. Store it in secure storage and send it
   as `Authorization: Bearer <token>` (or `?token=` on WebSocket/download URLs).

```http
POST /api/v1/pair
{"code": "ABCD2345", "name": "Pixel 8"}

200 {"ok": true, "token": "...", "device": {...},
     "server": {"host": "...", "port": 8001, "tls": true,
                "fingerprint": "AA:BB:...", "api": "/api/v1"}}
401 {"error": "invalid or expired code"}
429 {"error": "too many attempts", "retry": 300}
```

Codes are single-use, constant-time compared, and expire. Eight failed attempts
from one address lock pairing for five minutes.

## Permissions

| Level | May |
|---|---|
| `read_only` | read devices, audit, tasks, routines, reminders, files, confirmations |
| `assistant` | + chat, push-to-talk audio, screen capture, upload, volume/media/WoL actions |
| `full_control` | + lock PC, open apps, approve confirmations, change permissions, revoke devices |

The level is fixed by the pairing code. A `full_control` device may change
another device's level with `PATCH /devices/{id}`; an `assistant` device cannot.

## Endpoints

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/info` | token | server + device info |
| POST | `/pair` | code | exchange a code for a device token |
| GET | `/devices` | read_only | paired devices |
| PATCH | `/devices/{id}` | full_control | set `{"permission": "..."}` |
| DELETE | `/devices/{id}` | full_control | revoke one device |
| POST | `/devices/revoke-all` | full_control | revoke all but the caller |
| GET | `/audit` | read_only | last 200 audited events |
| POST | `/chat` | assistant | `{"text": "..."}` or `{"enc": "<b64>"}` |
| GET | `/screen.jpg` | assistant | JPEG of the primary screen |
| POST | `/files` | assistant | multipart upload (`file`) |
| GET | `/files` | read_only | list uploads |
| GET | `/files/{name}?token=` | read_only | download an upload |
| GET | `/tasks` | read_only | last 20 background tasks |
| GET | `/routines` | read_only | routines |
| GET | `/reminders` | read_only | routines of kind `say` |
| GET | `/confirmation` | read_only | the banner waiting now, or null |
| POST | `/confirm/{id}` | full_control | `{"approve": true|false}` |
| POST | `/actions/{name}` | per action | quick actions |

### Encrypted chat

`enc` is `base64(nonce[12] ‖ AES-256-GCM ciphertext)` under the key derived
with PBKDF2-SHA256 (200 000 rounds) from the pairing code. A tampered payload is
refused with 400; there is no CBC fallback.

### Actions

| Name | Permission | Body |
|---|---|---|
| `volume_up`, `volume_down` | assistant | `{"step": 10}` |
| `volume_mute` | assistant | — |
| `media_play_pause`, `media_next`, `media_previous` | assistant | — |
| `wol_info` | assistant | — (returns MAC + guidance) |
| `lock` | full_control | — |
| `open_app` | full_control | `{"app": "notepad"}` |

Anything not in this table is 404. Shutdown, delete and send-message are not
phone actions: they go through the existing confirmation gate, and a phone with
`full_control` may approve or cancel that banner.

## WebSocket: `/events?token=`

First message is `hello` with the device, permission and server info. Then a
stream of:

```json
{"type":"status","state":"listening|thinking|speaking|idle","ts":...}
{"type":"message","role":"user|assistant","text":"...","ts":...}
{"type":"file_received","name":"...","size":123}
{"type":"confirmation_request","id":"...","title":"...","detail":"...","expires_in":90}
{"type":"confirmation_cleared"}
{"type":"audio_out","mime":"audio/pcm;rate=24000","data":"<base64 PCM>"}
```

`audio_out` is sent only to devices with at least `assistant`. A revoked device
is disconnected on its next request (the socket closes with 4001).

## WebSocket: `/audio?token=`

Push-to-talk. Send raw 16-bit mono PCM frames at 16 kHz; they are handed to the
PC's Live session as if they came from the local microphone. Requires
`assistant`; `read_only` sockets close with 4003. The assistant's reply arrives
on `/events` as `audio_out` at 24 kHz.

## Discovery

An mDNS responder advertises `_edith._tcp.local` with:

| Record | Value |
|---|---|
| SRV | the dashboard port |
| TXT | `api=/api/v1`, `tls=0|1`, `fp=<certificate fingerprint>` |
| A | LAN IPv4 address(es) |

Discovery is a convenience, **not** a trust decision: a discovered server still
has to be paired with a code from the PC. If Avahi/Bonjour already owns port
5353, advertising is skipped and the QR path still works.

## Security notes

- Tokens are stored as SHA-256 hashes; comparisons use `secrets.compare_digest`.
- Revoking a device invalidates its token immediately. **DISCONNECT ALL
  DEVICES** in the PC's SETUP drawer revokes every paired phone.
- Every pairing, chat, action, confirmation and file transfer is written to the
  audit log (max 500 entries, in memory only).
- The API is LAN-only by design. Never port-forward it; use a VPN (Tailscale is
  detected by the app) for remote access.
