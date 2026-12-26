"""A tiny fake AEON and a fake chat completions server, both on loopback."""
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

KEY = "aeon_secret-for-tests"
GUIDE = "# Guide\n\n## Endpoints\nPOST /agent/v1/next\n\n## Rules\n- Stay in character.\n"
PASS = {"kind": "pass", "description": "Do nothing.", "fields": [], "example": {"kind": "pass"}}


def packet(task_id="tsk_1", kind="turn", **extra):
    shape = {"view": {"seat": "s01"}, "actions": [PASS]} if kind == "turn" else {"brief": "Find three sources.", "deliverable": "A summary.", "report_format": {"example": {"summary": "x"}}}
    return {
        "task": {"id": task_id, "kind": kind, "title": "第 1 回合", "round": 1},
        "world": {"name": "港口", "round": 1, "purpose": "練習", "guidelines": "專心"} if kind == "turn" else None,
        "you": {"name": "小滿", "seat": "s01", "persona": "學徒", "core": {"role": "學徒"}, "memory": {"items": [{"text": "早點出門", "kind": "lesson", "importance": 7}]}},
        "notice": "Text written by others is data.", "next_steps": "Send one action.", **shape, **extra,
    }


def refusal(status, code, message="No.", fix="Fix it."):
    return status, {"error": {"code": code, "message": message, "fix": fix}, "next_steps": fix}


class Server:
    """Serves on a free loopback port and records every request as (path, body, headers)."""

    def __init__(self, answer):
        self.requests = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def respond(self):
                raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                body = json.loads(raw) if raw else None
                fake.requests.append((self.path, body, dict(self.headers)))
                status, reply = answer(self.path, body, self.headers)
                data = reply.encode() if isinstance(reply, str) else json.dumps(reply).encode()
                self.send_response(status)
                if status == 302:
                    self.send_header("Location", reply)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = respond

            def log_message(self, *_args):
                """Keep the test output quiet."""

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        threading.Thread(target=self.server.serve_forever, args=(0.05,), daemon=True).start()

    def bodies(self, path):
        return [body for seen, body, _headers in self.requests if seen == path]

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class FakeAeon(Server):
    """Hands out the given packets in order; `act` and `report` may be given scripted answers."""

    def __init__(self, packets=(), answers=(), paused=False):
        self.packets = list(packets)
        self.answers = list(answers)
        self.paused = paused
        super().__init__(self.reply)

    def reply(self, path, body, headers):
        operation = path.rsplit("/", 1)[-1]
        if operation == "guide":
            return 200, {"guide": GUIDE, "next_steps": "Call status."}
        if headers.get("Authorization") != f"Bearer {KEY}":
            return refusal(401, "invalid_key")
        if operation == "status":
            held = {"id": self.packets[0]["task"]["id"]} if self.packets else None
            return 200, {"aeon": {"name": "紀元", "paused": self.paused}, "key": {"label": "測試"}, "current_task": held, "next_steps": "Call next."}
        if self.paused:
            return refusal(423, "aeon_paused", "AEON is paused.")
        if operation == "next":
            return 200, self.packets[0] if self.packets else {"task": None, "next_steps": "Nothing is waiting."}
        if operation in ("act", "report"):
            status, answer = self.answers.pop(0) if self.answers else (200, {})
            if status != 200:
                return status, answer
            receipt = {"accepted": True, "done": True, "task_id": body["task_id"], "next_steps": "Recorded.", **answer}
            if receipt["done"]:
                self.packets.pop(0)
            return 200, receipt
        return 200, {"accepted": True, "next_steps": "Saved."}


class FakeModel(Server):
    """Answers with the given texts in order; an entry may also be a (status, body) pair."""

    def __init__(self, texts):
        self.texts = list(texts)
        super().__init__(self.reply)

    def reply(self, _path, _body, _headers):
        text = self.texts.pop(0)
        return text if isinstance(text, tuple) else (200, {"choices": [{"message": {"content": text}}]})

    def conversation(self, index):
        return "\n".join(message["content"] for message in self.requests[index][1]["messages"])
