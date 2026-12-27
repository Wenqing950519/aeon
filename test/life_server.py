"""Local test helpers against a throwaway AEON, never the operator's database."""
from contextlib import contextmanager
from pathlib import Path
import json
import os
import socket
import subprocess
import tempfile
import time
from urllib.request import Request, ProxyHandler, build_opener


ROOT = Path(__file__).resolve().parents[1]
DIRECT = build_opener(ProxyHandler({}))


# Two different texts, as a public AEON needs them. They open nothing but the throwaway one below.
PUBLIC = {"AEON_MODE": "public", "AEON_SESSION_KEY": "test-session-key-" + "s" * 32, "AEON_SETUP_CODE": "test-setup-code-" + "c" * 32}


@contextmanager
def server(settings=None):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    with tempfile.TemporaryDirectory(prefix="aeon-ui-") as temp:
        env = {**os.environ, "AEON_PORT": str(port), "AEON_MODE": "local", "AEON_DATA": temp, **(settings or {})}
        process = subprocess.Popen(["node", "scripts/dev.mjs"], cwd=ROOT, env=env, stdout=subprocess.PIPE)
        try:
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError("AEON exited during startup")
                try:
                    api(url, "admin/session")
                    break
                except OSError:
                    time.sleep(.05)
            yield url
        finally:
            process.terminate()
            process.wait(timeout=10)
            process.stdout.close()


def api(url, path, body=None):
    headers = {"Content-Type": "application/json", "X-Aeon": "1", "Origin": url}
    data = json.dumps(body).encode() if body is not None else None
    with DIRECT.open(Request(f"{url}/api/{path}", data, headers=headers), timeout=12) as response:
        return json.load(response)
