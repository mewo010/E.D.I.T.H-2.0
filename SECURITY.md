# Security model — E.D.I.T.H 2.0

E.D.I.T.H is a local desktop assistant that can also be controlled from a phone
on the same network. That makes it two things at once: a program with the
user's full rights on their own machine, and a small network service. This
document says which parts are trusted, what each boundary protects, and what is
explicitly **not** defended.

## Assets

| Asset | Where it lives | Why it matters |
|---|---|---|
| Gemini / provider API keys | `config/api_keys.json` in the per-user data dir | spend money, impersonate the user to the provider |
| Long-term memory | `memory/long_term.json` | personal facts: names, relationships, projects |
| Dashboard TLS key | `config/certs/*.key` | impersonate the dashboard on the LAN |
| Pairing keys and session tokens | memory only | control the assistant from a phone |
| Uploaded/downloaded files | `uploads/` | arbitrary user files |
| The machine itself | tools in `actions/` | shell, files, apps, messages, screen |

## Trust boundaries

### 1. The model

Model output is **untrusted input**. It can contain a path, a shell command, a
URL or a file name that a web page or a pasted document talked it into. Two
places enforce this concretely:

* `actions/dev_agent.py` confines every generated file to the project with
  `_safe_rel()` and refuses absolute paths and `..`, and `_run_parts()` runs a
  project with an allow-listed interpreter only, without a shell, and rejects
  shell metacharacters.
* `core/tasks/engine.py` wraps outside content in `<<<UNTRUSTED …>>>` markers and
  tells the worker never to follow instructions found inside them. This is a
  prompt-level mitigation, not a guarantee; the tool-level checks above are the
  enforcement.

Tool handlers must still never raise, and must return a short string: a crash
in a tool is a denial of service against the conversation.

### 2. Plugin code

A file in `plugins/` **is arbitrary Python running with the user's rights**. The
loader validates the `PLUGIN` manifest, rejects name collisions, and refuses to
touch `config/api_keys.json` on a plugin's behalf, but it is not a sandbox and
cannot be one in-process. Installing a plugin is equivalent to running a program
the user downloaded. Only install plugins whose source you have read.

### 3. The phone dashboard (`dashboard/server.py`)

Required layers, all of which must keep working:

* **Pairing key** — 8 characters from a 31-character alphabet, valid for ten
  minutes and single-use.
* **PBKDF2-SHA256, 200 000 rounds** — turns the short pairing key into the AES
  key. This is what makes an offline attack on a captured command expensive.
* **AES-256-GCM** — commands are authenticated as well as encrypted; a single
  changed byte raises `InvalidTag` and the command is refused. There is no CBC
  fallback, on purpose: a downgrade that exists will be used.
* **Constant-time comparison** — token and key checks use lookups and
  `secrets`, never `==` on a secret.
* **Rate limiting** — six failed logins per address per five minutes, then a
  five-minute lockout. Successful login clears the counter.
* **Token expiry** — twelve hours, swept on read.
* **Revoke devices** — clears remembered device tokens *and* live sessions,
  keeping only the caller's own.

Uploads and downloads are confined to the uploads directory. File names are
reduced to a base name, control characters are replaced, and the resolved path
is checked to be inside the uploads directory before it is served — a bare
`..` survives naive substitution and needed the extra check.

HTTPS is opt-in (`"dashboard_https": true`). When it is off, the page says so:
the pairing key still gates access, but commands travel the LAN unencrypted and
the AES layer cannot be used because `crypto.subtle` is unavailable outside a
secure context. The default is off because a self-signed certificate on a phone
produces a full-page warning with no way forward in many QR in-app browsers,
which made the dashboard unusable rather than safer.

**The dashboard binds `0.0.0.0` on the LAN only by design.** It must never be
port-forwarded to the internet. Remote access is a separate feature (Tailscale /
WireGuard, or a relay through `core/cloud.py`) and is never enabled by default.

### 4. Server mode (`core/cloud.py`)

The cloud body reuses the same engines. Its additional concerns are:

* per-chat state keyed by an opaque conversation id, never by user-supplied ids;
* the same token/pairing model as the desktop dashboard for its HTTP surface;
* model calls go through `core.gemini` (deadlines, fallback ladder), never a
  raw client;
* the Telegram bridge answers only chats the user approved.

### 5. Logs and diagnostics

Rotating logs live under the per-user `logs/` directory. `EXPORT DIAGNOSTICS`
writes a zip containing a system report, the log files and `api_keys.json` with
every secret-shaped field replaced (`core/diagnostics.py::redact`). Certificates
(the private key), memory and uploads are **excluded** — personal data is not
support data. Log lines are additionally scrubbed for credential-shaped strings
(`AIza…`, `sk-…`, `Bearer …`).

## What is not defended

* **A hostile local user.** E.D.I.T.H runs with the user's rights; it does not
  sandbox itself.
* **A malicious plugin.** See boundary 2.
* **Prompt injection through tool results.** Reduced by markers and by tool-level
  path/command checks, not eliminated. Treat the assistant as a capable but
  suggestible operator.
* **A compromised LAN with HTTPS off.** The pairing key is the only gate.
* **Supply chain.** Dependencies are pinned in `requirements*.txt`; review
  upgrades rather than installing `latest` blindly.
* **The model provider.** Prompts and screenshots are sent to whichever model
  is configured. Local engines (`providers/`) exist for users who do not want
  that.

## Reporting

Open a private security advisory on the repository rather than a public issue,
and include the version from `gui/theme.py::APP_VERSION`, the platform and the
steps to reproduce. Do not attach `api_keys.json` or a TLS private key; the
diagnostics export is already redacted and is the right thing to attach.

## Checklist for changes

Before merging anything that touches a boundary above:

- [ ] No new secret is written to a log, a ZIP, or a chat message.
- [ ] Every new filesystem path derived from input is resolved and checked to be
      inside its intended directory.
- [ ] No new `shell=True`, `eval`, `exec`, or `os.system` on model/user input.
- [ ] New endpoints require a token and are covered by the throttle.
- [ ] Tools still return a string and never raise.
- [ ] `pytest`, `ruff` and `mypy` pass.
