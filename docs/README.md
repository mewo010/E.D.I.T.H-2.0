# Documentation

| Document | What it covers |
|---|---|
| [handbook.md](handbook.md) | The full manual: features, every release, plugin authoring, troubleshooting, project structure |
| [../SECURITY.md](../SECURITY.md) | Threat model, dashboard guarantees, what is out of scope |
| [../AGENTS.md](../AGENTS.md) | Rules for coding agents and contributors (threading, tools, plugins) |
| [../CHANGELOG.md](../CHANGELOG.md) | What changed, release by release |
| [releasing.md](releasing.md) | How to cut a release: push a `vX.Y.Z` tag or use Run workflow, and what each job produces |
| [windows-installer.md](windows-installer.md) | What the Windows build bundles, and how `EDITH-Setup-<version>.exe` is put together |
| [api.md](api.md) | The versioned `/api/v1` used by the Android app: pairing, tokens, permissions, events, files, actions |
| [android-signing.md](android-signing.md) | Creating a keystore and the four signing secrets |
| [../mobile/README.md](../mobile/README.md) | The Flutter companion: features, mock mode, remote access, build |
| [implementation-report.md](implementation-report.md) | What this hardening pass delivered, verified, and did not |

## Keeping docs current

- The product name is **E.D.I.T.H 2.0**; the window and installer read
  `gui/theme.py::APP_VERSION`, so change it there first.
- Internal identifiers (`assistant_name`, config keys, module and folder names)
  are deliberately **not** renamed: they are what existing installations saved.
- Screenshots and long release history belong in `handbook.md`; the root
  `README.md` stays short enough to read in a minute.
