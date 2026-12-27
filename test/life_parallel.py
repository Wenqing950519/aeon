"""Check a shared life key with real HTTP clients, a private server and a synthetic model."""
from http.server import ThreadingHTTPServer
import json
import sys
from threading import Barrier, Lock, Thread

from life_process import LocalModel, client
from life_server import api, server


class Simultaneous(LocalModel):
    def do_POST(self):
        with self.server.lock:
            self.server.active += 1
            self.server.peak = max(self.server.peak, self.server.active)
            self.server.requests += 1
            first = self.server.requests <= 2
        try:
            # Neither of the first two calls can finish before both have reached the model.
            if first:
                self.server.pair.wait(timeout=6)
            super().do_POST()
        finally:
            with self.server.lock:
                self.server.active -= 1


def run():
    with server() as url, ThreadingHTTPServer(("127.0.0.1", 0), Simultaneous) as model:
        profiles = [{"name": f"Resident {n}"} for n in range(144)]
        added = api(url, "eras/living/import", {"profiles": profiles, "version": 1})
        ids = [row["id"] for row in added["members"]]
        api(url, "life", {"residents": ids, "enabled": True, "continuous": True, "social": True})
        api(url, "life/parallelism", {"parallelism": 2})
        key = api(url, "keys", {"label": "Shared", "scope": {"type": "life"}, "step_limit": 5})["secret"]
        endpoint = f"http://127.0.0.1:{model.server_port}/v1"
        model.forbidden, model.packets = key.encode(), []
        model.lock, model.pair = Lock(), Barrier(2)
        model.active = model.peak = model.requests = 0
        thread = Thread(target=model.serve_forever, daemon=True)
        thread.start()
        try:
            client(url, key, [sys.executable, "-B", "kit/runner.py", "--life", "--continuous", "--workers", "4",
                              "--max-steps", "4", "--interval", "1", "--model-url", endpoint, "--model", "day"])
        finally:
            model.shutdown()
            thread.join(timeout=2)
        assert model.peak == 2
        assert len(model.packets) == 8
        assert len({p["you"]["name"] for p in model.packets}) == 4
        people = api(url, "life")["residents"]
        assert len(people) == 144 and all(p["enabled"] and not p["connection"] for p in people)
        assert sum(p["completed"] for p in people) == 4
        assert api(url, "keys")["keys"][0]["steps_used"] == 4
        assert api(url, "life/board")["participants"] == 144
        assert key not in json.dumps(model.packets)
        print("144 present, 4 workers, 2 simultaneous model requests, 4 distinct residents, 4 total steps.")


if __name__ == "__main__":
    run()
