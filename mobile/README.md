# E.D.I.T.H — Android companion

Flutter app that talks to the E.D.I.T.H desktop over the versioned `/api/v1`
API (see [`../docs/api.md`](../docs/api.md)). It is a **client only**: the PC
must be running in the same LAN, or reached through a private mesh (Tailscale,
WireGuard).

## What it does

| Tab | Features |
|---|---|
| Chat | streaming assistant replies, push-to-talk (record → upload → play the spoken answer) |
| Activity | live status (listening / thinking / speaking), tasks and routines, reminders, confirmation prompts |
| Files | upload from the phone, download from the PC, progress and errors |
| Screen | PC screenshot, pull to refresh |
| Settings | quick actions (lock, volume, media, open app, Wake-on-LAN info), paired devices list with revoke, permission level, notification and lock toggles, unpair |

Pairing is a QR code from the PC: `edith://pair?host=…&port=…&token=…&fp=…`.
The certificate fingerprint in `fp` is pinned; the app compares it against the
server certificate for every connection and refuses a mismatch. No Android
network-security exception is used, so there is never a "proceed anyway"
browser warning.

Tokens are stored in `flutter_secure_storage` (Android Keystore). The optional
app lock uses `local_auth` biometrics with a PIN fallback.

## Mock mode (no PC needed)

The pairing screen has **Try the demo**. It starts `MockEdithApi`, an in-process
fake server that emits status changes, streamed replies, tasks, reminders and
confirmation requests, and answers quick actions — everything except real
files and screenshots that need a PC. The app bar shows a `DEMO` chip and the
session is never written to secure storage. Widget tests use the same fake.

## Remote access without opening router ports

The settings tab has a **Remote access** guide, and pairing detects mesh
addresses (100.64.0.0/10 CGNAT for Tailscale, 10/172.16/192.168 ranges are
shown as "local"). Recommended, in order:

1. **Tailscale** — install on the PC and the phone, sign both into the same
   tailnet, pair using the PC's `100.x.y.z` address and the API port. Nothing
   is exposed to the internet; access is per-device and revocable.
2. **WireGuard** — your own server or a home router with a WireGuard peer for
   the phone; pair over the tunnel address.
3. **Same Wi-Fi** — mDNS advertising (`_edith._tcp`) lets the phone find the PC
   automatically on the local network.

Never forward the API port on the router: `/api/v1` is protected by a
per-device token and TLS pinning, but it is not hardened to face the internet.

## Build

Flutter 3.50.1 / Dart 3.14 (pinned in `.github/workflows/android.yml`).

```bash
flutter pub get
flutter analyze
flutter test
flutter build apk --debug          # build/app/outputs/flutter-apk/app-debug.apk
flutter build appbundle --debug    # build/app/outputs/bundle/debug/app-debug.aab
```

Release signing is read from `android/key.properties` (`storeFile`,
`storePassword`, `keyAlias`, `keyPassword`). The file is gitignored; CI writes
it only when the `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` secrets exist. Without it the
release build falls back to the debug key so the artifact is still installable.

## Limitations

- Android only; no iOS project.
- Notifications are local (the app must be running or recently backgrounded to
  receive events; a push relay is out of scope).
- The app has not been run on a physical device in this repository's CI — only
  analyzed, unit/widget tested and built.
