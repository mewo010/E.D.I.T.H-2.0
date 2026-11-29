# Cutting a release

Everything is built and published by one workflow:
[`.github/workflows/release.yml`](../.github/workflows/release.yml). `ci.yml`
is only the pull-request check and never publishes anything.

## Two ways to start a release

### 1. Push a tag

```bash
git switch main
git pull
git tag v2.0.0
git push origin v2.0.0
```

The tag must match `vX.Y.Z` (`v2.0.0`, `v2.0.1`, `v2.1.0` …). The workflow
refuses anything else, including `v2.0` and `v2.0.0-rc1`.

### 2. Run the workflow

GitHub → **Actions** → **Release** → **Run workflow**:

- branch: the commit you want to release
- `version`: `2.0.1` (with or without the leading `v`)

The workflow validates the version, builds everything, and calls
`softprops/action-gh-release` with `tag_name: v<version>`, which creates the
tag on that commit. Do not also push the tag by hand for the same version —
one release per version.

## What runs, in order

| Job | Runner | What it does |
|---|---|---|
| `version` | ubuntu | validates the tag/input and publishes `version` to the other jobs |
| `test` | windows | `ruff check .`, `mypy`, `pytest -q`, `python scripts/smoke_windows.py` |
| `build-windows` | windows | PyInstaller folder build with the version in the EXE properties, Inno Setup → `EDITH-Setup-<version>.exe`, `EDITH-Portable-<version>.zip` |
| `build-android` | ubuntu | Flutter 3.50.1, `flutter analyze`, `flutter test`, APK + AAB with `versionName` = the version and `versionCode` = the workflow run number |
| `release` | ubuntu | downloads both artifacts, verifies every file exists, writes `SHA256SUMS.txt`, creates the release |

`build-windows` and `build-android` start together and both wait for `test`.
`release` needs both of them, so **one failed build means no release is
published** — there is no half-published version.

The release is named `E.D.I.T.H <version>`, with GitHub's auto-generated notes,
and carries:

```
EDITH-Setup-<version>.exe
EDITH-Portable-<version>.zip
EDITH-<version>.apk        (or EDITH-<version>-debug.apk)
EDITH-<version>.aab        (or EDITH-<version>-debug.aab)
SHA256SUMS.txt
```

## Android signing

The APK/AAB are signed with the real keystore only when all four repository
secrets exist (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` — see
[android-signing.md](android-signing.md)). Without them the Gradle config falls
back to the debug key and the files are named `…-debug.apk` / `…-debug.aab`, so
a store build is never mistaken for a test build.

If `mobile/android/` is missing, the Android job runs
`flutter create --platforms=android .` inside `mobile/` first.

## Version numbers in the artifacts

- The tag or input is the version everywhere: Inno `AppVersion`, the EXE's
  file properties, the APK `versionName` and the asset filenames.
- Android `versionCode` is the workflow **run number**, so every upload is
  newer than the last from Play's point of view.
- `gui/theme.py::APP_VERSION` is the in-app name and is not rewritten by the
  workflow; bump it in the same commit as the tag when the product name
  changes.

## Checking a release locally

```bash
# the same gate CI runs
ruff check .
mypy
pytest -q
python scripts/smoke_windows.py      # Windows: per-user config + HTTPS dashboard

# verify a downloaded asset
sha256sum -c SHA256SUMS.txt
```

The Windows build and the APK are **not** built locally in this project's
workflow; GitHub provides those runners and the Android SDK. `flutter analyze`
and `flutter test` are the local checks for the mobile app.
