"""scripts/smoke_windows.py — a real run of the Windows failure, without a window.

WHAT IT REPRODUCES
    The bug that made a real Windows run unusable:

        * core/paths.py put the config in %APPDATA%\\EDITH, but the app read
          `config/api_keys.json` beside the code;
        * the dashboard answered over plain HTTP while the phone app requires
          HTTPS.

    So this starts the app's headless parts with a fake key and checks, in
    order:

      1. the data directory is the per-user one (%APPDATA%\\EDITH);
      2. the config the app reads IS the file in that directory (the API key
         comes back out of it);
      3. the dashboard's app answers over HTTPS with the generated certificate;
      4. everything shuts down cleanly and the exit code is 0.

    It does not start the Qt window. Run it from the repository root:

        python scripts/smoke_windows.py

    The real config file is backed up before the fake key is written and put
    back afterwards, so running this on a working install is harmless.
"""
from __future__ import annotations

import json
import os
import ssl
import sys
import threading
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

FAKE_KEY = "smoke-test-NOT-A-REAL-KEY"
HOST = "127.0.0.1"


def fail(message: str) -> None:
    print(f"FAIL: {message}")
    raise SystemExit(1)


def check(label: str, condition: bool, detail: str = "") -> None:
    if not condition:
        fail(f"{label}{(' — ' + detail) if detail else ''}")
    print(f"  ok  {label}")


def main() -> int:
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

    from core import paths

    # ── 1. the data directory is the per-user one ───────────────────────────
    data = paths.data_dir()
    print(f"data dir: {data}")
    override = os.environ.get("EDITH_DATA_DIR", "").strip()
    if override:
        check("data dir is the EDITH_DATA_DIR override",
              data == Path(override).expanduser().resolve(), str(data))
    elif sys.platform == "win32":
        check("data dir is named EDITH", data.name == "EDITH", str(data))
        appdata = os.environ.get("APPDATA", "")
        check("%APPDATA%\\EDITH", bool(appdata) and str(data).lower()
              == str(Path(appdata) / "EDITH").lower(), str(data))
    else:
        check("data dir is named EDITH", data.name == "EDITH", str(data))
        check("outside the repository", ROOT.resolve() not in data.resolve().parents,
              f"{data} is under {ROOT}")

    paths.ensure_dirs()
    cfg_file = paths.config_file()
    check("config lives in the data dir", data.resolve() in cfg_file.resolve().parents,
          str(cfg_file))

    # ── 2. write a fake key, read it back through the app's own code path ────
    original = cfg_file.read_bytes() if cfg_file.is_file() else None
    cfg = {}
    if original:
        try:
            cfg = json.loads(original.decode("utf-8"))
        except Exception:
            cfg = {}
    cfg.update({"gemini_api_key": FAKE_KEY, "os_system":
                "windows" if sys.platform == "win32" else sys.platform})
    cfg_file.write_text(json.dumps(cfg, indent=2), encoding="utf-8")

    try:
        from core import gemini
        check("gemini reads the per-user config", gemini.api_key(refresh=True) == FAKE_KEY)

        # main.py's own config path. Checked from the source first so the
        # assertion still runs on a machine without an audio stack, then for
        # real where main.py can be imported (the Windows runner can).
        import ast
        tree = ast.parse((ROOT / "main.py").read_text(encoding="utf-8"))
        assignment = next(
            node for node in tree.body
            if isinstance(node, ast.Assign)
            and any(getattr(t, "id", None) == "API_CONFIG_PATH" for t in node.targets))
        expression = ast.unparse(assignment.value)
        check("main.py routes its config through core/paths.py",
              "config_file" in expression, expression)
        try:
            import main as app
        except Exception as exc:        # no audio device stack on this machine
            print(f"  --  main.py import skipped ({type(exc).__name__}: {exc})")
        else:
            check("main.py reads the per-user config",
                  app.API_CONFIG_PATH.resolve() == cfg_file.resolve(),
                  str(app.API_CONFIG_PATH))
            check("main.py returns the saved key", app._get_api_key() == FAKE_KEY)

        # ── 3. the dashboard answers over HTTPS ─────────────────────────────
        import uvicorn
        from dashboard import server as dash

        dserver = dash.DashboardServer()
        use_ssl = dserver._ssl_enabled()
        check("HTTPS is the default", use_ssl)
        certs = paths.certs_dir()
        key_pem, crt_pem = certs / "jarvis.key", certs / "jarvis.crt"
        check("certificate generated on first run",
              key_pem.is_file() and crt_pem.is_file(), str(certs))

        port = dash.SECURE_PORT
        uv = uvicorn.Server(uvicorn.Config(
            dserver.app, host=HOST, port=port, log_level="warning",
            ssl_keyfile=str(key_pem), ssl_certfile=str(crt_pem)))
        thread = threading.Thread(target=uv.run, daemon=True, name="smoke-dashboard")
        thread.start()

        ctx = ssl.create_default_context()
        ctx.check_hostname = False           # the certificate is self-signed
        ctx.verify_mode = ssl.CERT_NONE
        url = f"https://{HOST}:{port}/login"
        deadline = time.monotonic() + 30
        body = ""
        last_error = ""
        while time.monotonic() < deadline:
            try:
                with urllib.request.urlopen(url, context=ctx, timeout=3) as resp:
                    body = resp.read().decode("utf-8", "replace")
                break
            except Exception as e:
                last_error = f"{type(e).__name__}: {e}"
                time.sleep(0.5)
        check(f"dashboard answers over HTTPS ({url})", bool(body), last_error)
        check("login page is served", "<html" in body.lower())

        uv.should_exit = True
        thread.join(timeout=15)
        check("dashboard stopped cleanly", not thread.is_alive())
    finally:
        if original is not None:
            cfg_file.write_bytes(original)
        else:
            cfg_file.unlink(missing_ok=True)

    print("\nSMOKE OK")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except SystemExit:
        raise
    except Exception as exc:            # a stack trace is not a smoke result
        print(f"FAIL: {type(exc).__name__}: {exc}")
        raise SystemExit(1)
