# Signing the Android app

The Android workflow builds a **debug-signed APK** whenever the release signing
secrets are absent, so a fork or a pull request never fails for lack of a
keystore. Add the four secrets below to produce a properly signed release APK
and AAB.

## 1. Create a keystore (once, keep it forever)

```bash
keytool -genkeypair -v \
  -keystore edith-release.jks \
  -alias edith \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -storetype JKS
```

Choose a strong store password and key password and record them somewhere safe.
**Losing this file means you cannot publish an update to an installed app** —
Android refuses an APK signed with a different key. Never commit it: `.gitignore`
already excludes `*.jks` and `*.keystore`.

## 2. Base64-encode it

```bash
# macOS / Linux
base64 -w0 edith-release.jks > edith-release.jks.b64

# Windows PowerShell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("edith-release.jks")) | Set-Content edith-release.jks.b64
```

## 3. Add repository secrets

Settings → Secrets and variables → Actions → New repository secret:

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | the contents of `edith-release.jks.b64` |
| `ANDROID_KEYSTORE_PASSWORD` | the store password |
| `ANDROID_KEY_ALIAS` | `edith` |
| `ANDROID_KEY_PASSWORD` | the key password |

The workflow writes `android/key.properties` and the keystore into the build
workspace only; both are removed with the runner.

## 4. How the build chooses

`android.yml` and `release.yml` check all four secrets. If any is missing they
report that and build `app-debug.apk`, named `EDITH-debug.apk`, so the artifact
is obviously not a store build. When all four are present they build
`EDITH.apk` (release) and `EDITH.aab` (Play Store bundle).

Release assets always include `SHA256SUMS.txt`; verify a download with:

```bash
sha256sum -c SHA256SUMS.txt
```
