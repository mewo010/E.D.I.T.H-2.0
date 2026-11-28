#!/usr/bin/env python3
"""Fail CI when a secret or a secret-bearing file is tracked by git.

Checks the *tracked* tree (git ls-files), not the working directory, so a local
api_keys.json that .gitignore already covers does not fail the build — but one
that somebody committed with `git add -f` does. Run locally with:

    python scripts/check_secrets.py
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

FORBIDDEN_NAMES = re.compile(
    r"(^|/)(api_keys\.json|long_term\.json|key\.properties|"
    r"client_secret[^/]*\.json|token[^/]*\.json|credentials[^/]*\.json)$",
    re.IGNORECASE,
)
FORBIDDEN_DIRS = ("config/certs/", "config/whatsapp_web/")

#: (label, pattern, minimum match length that counts). Deliberately narrow so
#: documentation examples and test fixtures do not trip it, while a real key
#: pasted into a file does.
SECRET_PATTERNS = (
    ("Google API key", re.compile(r"AIza[0-9A-Za-z_\-]{35}")),
    ("OpenAI-style key", re.compile(r"\bsk-[A-Za-z0-9_\-]{32,}")),
    ("Slack token", re.compile(r"\bxox[abprs]-[A-Za-z0-9\-]{10,}")),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}")),
    ("Private key block", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")),
)

SKIP_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".obj", ".woff",
                 ".woff2", ".ttf", ".zip", ".exe", ".apk", ".aab", ".jks",
                 ".keystore", ".pyc"}
SKIP_FILES = {"LICENSE"}          # legal text, never a credential


def tracked_files() -> list[str]:
    out = subprocess.run(["git", "ls-files"], capture_output=True, text=True,
                         check=False)
    if out.returncode != 0:
        print("check_secrets: not a git checkout; nothing to scan")
        return []
    return [line for line in out.stdout.splitlines() if line.strip()]


def main() -> int:
    problems: list[str] = []
    for rel in tracked_files():
        name = rel.replace("\\", "/")
        if FORBIDDEN_NAMES.search(name) or any(d in name for d in FORBIDDEN_DIRS):
            problems.append(f"tracked secret-bearing file: {name}")
            continue
        if Path(name).name in SKIP_FILES or Path(name).suffix.lower() in SKIP_SUFFIXES:
            continue
        try:
            text = Path(rel).read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for label, pattern in SECRET_PATTERNS:
            if pattern.search(text):
                problems.append(f"{label} found in {name}")

    if problems:
        print("Secret scan FAILED:")
        for p in problems:
            print("  -", p)
        print("\nRemove the file/value from the index and rotate the credential.")
        return 1
    print(f"Secret scan passed ({len(tracked_files())} tracked files).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
