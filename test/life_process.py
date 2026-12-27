"""Real loopback client processes and storage. The model HTTP responses are synthetic."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import subprocess
import sys
from threading import Thread

from life_server import ROOT, api, server


class LocalModel(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_POST(self):
        payload = self.rfile.read(int(self.headers["Content-Length"]))
        if self.headers.get("Authorization") or self.server.forbidden in payload or self.path != "/v1/chat/completions":
            self.send_error(400)
            return
        body = json.loads(payload)
        messages = body["messages"]
        data = json.loads(messages[1]["content"])
        assert len(messages) == 2
        self.server.packets.append(data)
        if body["model"] == "recover" and len(self.server.packets) == 2:
            self.send_error(429)
            return
        if "decision" in data:
            answer = {"open_question": "平日可以把收音機留在哪裡？" if body["model"] == "day" else "收件之後多久能取件？"}
        else:
            choice = "roster" if body["model"] in ("day", "recover") else "dropbox"
            answer = {"kind": "read", "source": choice, "intent": "志工什麼時候在？", "reason": "想把現場情況和公告核對。"}
        data = json.dumps({"choices": [{"message": {"content": json.dumps(answer, ensure_ascii=False)}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


@contextmanager
def local_model(key):
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalModel) as service:
        service.forbidden = key.encode()
        service.packets = []
        thread = Thread(target=service.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{service.server_port}/v1", service.packets
        finally:
            service.shutdown()
            thread.join(timeout=2)


def client(url, key, command, success=True):
    env = dict(os.environ, AEON_KEY=key, AEON_URL=url, PYTHONUTF8="1", NO_PROXY="127.0.0.1,localhost")
    proc = subprocess.run(command, cwd=ROOT, env=env, capture_output=True, timeout=15)
    assert key.encode() not in proc.stdout + proc.stderr
    if (proc.returncode == 0) != success:
        raise AssertionError(f"{command[1]} returned {proc.returncode}")
    return proc.stdout


def visit(url, resident_id, name):
    scope = {"type": "life", "resident_id": resident_id}
    key = api(url, "keys", {"label": name, "scope": scope, "step_limit": 1})["secret"]
    with local_model(key) as (endpoint, packets):
        command = [sys.executable, "-B", "kit/runner.py", "--life", "--model-url", endpoint, "--model", name,
                   "--label", name + "-runner", "--max-steps", "1", "--request-id", name]
        client(url, key, command)
        assert len(packets) == 2
        assert "material" not in packets[0] and packets[1]["material"]
        assert all("run_id" not in packet for packet in packets)
        return packets[0], key


def compare_after_handoff(url, person):
    """Use the ordinary task client on three copies of the resident who just moved."""
    path = "residents/" + person
    before = api(url, path)
    history = api(url, path + "/life")
    snapshot = api(url, path + "/snapshots", {"revision": history["life"]["revision"]})["snapshot"]
    assert len(snapshot["life"]["evidence"]) == 4
    plan = api(url, path + "/comparisons", {
        "snapshot_id": snapshot["id"], "name": "換人之後的三組對照", "seed": 22, "config": {"max_steps": 3},
    })
    command = [sys.executable, "-B", "kit/aeon.py", "--client", "study", "--model", "scripted"]
    assert {row["condition"] for row in plan["worlds"]} == {"full", "no_preferences", "baseline"}
    for branch in plan["worlds"]:
        world, condition = branch["world_id"], branch["condition"]
        api(url, f"worlds/{world}/start", {})
        scope = {"type": "world", "world_id": world}
        token = api(url, "keys", {"scope": scope, "label": "副本驗收"})["secret"]
        raw = client(url, token, command + ["next"])
        packet = json.JSONDecoder().raw_decode(raw.decode("utf-8"))[0]
        if condition == "baseline":
            assert "life" not in packet["you"]
        else:
            life = packet["you"]["life"]
            assert life["evidence"] == snapshot["life"]["evidence"]
            assert life["preferences"] == (snapshot["life"]["preferences"] if condition == "full" else [])
        for n, kind in enumerate(("catalog", "finish"), 1):
            client(url, token, command + ["act", json.dumps({"kind": kind}), "--task", packet["task"]["id"], "--step", str(n)])
    report = api(url, path + "/snapshots")["reports"][0]
    assert report["comparison_id"] == plan["comparison_id"]
    assert report["completed"] == 3 and not report["limitations"]
    assert all(len(row["steps"]) == 2 for row in report["rows"])
    assert api(url, path) == before
    assert api(url, path + "/life") == history


def continuous(name, persona, is_english):
    """Somebody who lives on by themselves until the connection is used up, and is told of the district in their own language."""
    with server() as url:
        person = api(url, "residents", {"name": name, "persona": persona})["resident"]["id"]
        api(url, "life", {"residents": [person], "enabled": True, "continuous": True})
        scope = {"type": "life", "resident_id": person}
        key = api(url, "keys", {"label": "常駐", "scope": scope, "step_limit": 2})["secret"]
        with local_model(key) as (endpoint, packets):
            client(url, key, [sys.executable, "-B", "kit/runner.py", "--life", "--continuous",
                              "--interval", "1", "--model-url", endpoint, "--model", "day"])
            assert len(packets) == 4 and packets[2]["growth"]["interests"]
            told = [item["text"] for item in packets[0]["notices"]] + [packets[1]["material"]["text"], packets[2]["growth"]["interests"][0]["name"]]
            assert [text.isascii() for text in told] == [is_english] * len(told), told
            assert packets[2]["you"]["name"] == name
        assert api(url, "life")["residents"][0]["remaining"] == 0
        assert not api(url, "aeon/export")["tables"]["tasks"]
        print(f"{name} stopped when the connection was used up, without any assigned task")


def resume_after_quota():
    # Keep actual HTTP and database operations. Only the clock during quota backoff is simulated.
    sys.path.insert(0, str(ROOT / "kit"))
    import runner
    with server() as url:
        person = api(url, "residents", {"name": "Rowan"})["resident"]["id"]
        api(url, "life", {"residents": [person], "enabled": True, "continuous": True})
        scope = {"type": "life", "resident_id": person}
        key = api(url, "keys", {"label": "quota", "scope": scope, "step_limit": 1})["secret"]
        engine = runner.Aeon(url, key, "lab", "recover")
        with local_model(key) as (endpoint, packets):
            model = runner.Model(endpoint, "recover", None, 5, defer_busy=True)
            worker = runner.LifeRunner(engine, model, lambda _: None)
            waits = []
            def wait(seconds):
                waits.append(seconds)
                assert len(waits) < 4, "unexpected poll"
            assert worker.continuous(None, None, 5, wait) == 1
            assert waits == [300, 5] and len(packets) == 3
            assert packets[1]["material"] == packets[2]["material"]
            row = api(url, "life")["residents"][0]
            assert row["completed"] == row["granted"] == 1 and not row["pending_id"]
            print("HTTP 429 after reservation recovered once with the last authorized step")


def run():
    resume_after_quota()
    continuous("晴", "安靜，喜歡觀察。", False)
    continuous("Clara", "Quiet, and likes to watch the river.", True)
    with server() as west:
        person = api(west, "residents", {"name": "曦"})["resident"]["id"]
        api(west, "life", {"residents": [person], "enabled": True, "grant": 8})
        first, previous = visit(west, person, "day")
        assert first["remaining"] == 8 and not first["evidence"]
        backup = api(west, "aeon/export")
        assert previous not in json.dumps(backup)
    # Neither the old database nor the first model service is running at this point.
    with server() as east:
        api(east, "aeon/import", {"backup": backup})
        command = ["node", "scripts/simulate-visit.mjs", "--interval", "0", "--steps", "2", "--resident", person]
        client(east, previous, command, success=False)
        second, _ = visit(east, person, "evening")
        assert second["remaining"] == 7 and "收音機" in second["open_question"]
        assert second["evidence"][0]["source"].endswith("/roster")
        assert "dropbox" in second["next_options"]
        choices = api(east, f"residents/{person}/life")["actions"]
        assert [row["result"]["environment"]["model"] for row in choices] == ["evening", "day"]
        key = api(east, "keys", {"label": "local", "scope": {"type": "life"}, "step_limit": 2})["secret"]
        client(east, key, command)
        client(east, key, command)
        row = api(east, "life")["residents"][0]
        assert row["completed"] == 4 and row["remaining"] == 4 and row["status"] == "ready"
        assert row["last"]["client"] == "示範代打"
        assert not api(east, "aeon/export")["tables"]["tasks"]
        compare_after_handoff(east, person)


if __name__ == "__main__":
    run()
    print("Two independent AEON servers, two simulated model endpoints, two runners and a fixture client passed")
    print("Three study branches completed after handoff, with the original resident and life history unchanged")
