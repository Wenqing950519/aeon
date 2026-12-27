import contextlib
import io
from threading import Barrier
import unittest
from unittest.mock import Mock

import runner


def status(**overrides):
    life = dict(parallelism=48, slots=48, ready=144, unconfirmed=0, key_remaining=None)
    return {"aeon": {"paused": False}, "life": {**life, **overrides}}


def packet(name):
    return {"status": "ok", "resident_id": name, "run_id": "life", "generation": 1, "revision": 0}


class Parallel(unittest.TestCase):
    def setUp(self):
        self.service = Mock()
        self.worker = runner.LifeRunner(self.service, Mock(), Mock())
        self.worker.step = Mock()
        self.waits = []

    def run_pool(self, replies, limit=None, workers=6):
        self.service.call.side_effect = replies
        return self.worker.continuous(limit, None, 4, self.waits.append, workers=workers)

    def requests(self):
        return [c.args[1] for c in self.service.call.call_args_list if c.args[0] == "life_next"]

    def test_parallel_requests_use_distinct_visits_and_one_total_cap(self):
        together = Barrier(2, timeout=4)
        self.worker.step.side_effect = lambda p: together.wait() if p["resident_id"] != "c" else None
        self.assertEqual(self.run_pool([status(slots=2), packet("a"), packet("b"), status(), packet("c")], 3), 3)
        requests = self.requests()
        self.assertEqual(len({r["request_id"] for r in requests}), 3)
        self.assertEqual(sum(r["max_steps"] for r in requests), 3)
        self.assertEqual(self.waits, [4])

    def test_model_waits_for_capacity_and_probes_one_before_resuming(self):
        self.worker.step.side_effect = [runner.Capacity(), runner.Capacity(), None, None, None]
        self.assertEqual(self.run_pool([status(slots=2), packet("a"), packet("b"), status(), packet("b"),
                                        status(), packet("a"), packet("b"), status(key_remaining=0)], workers=2), 3)
        self.assertEqual(self.waits, [300, 4, 4])

    def test_key_and_request_rate_limit_work_with_one_shared_clock(self):
        self.assertEqual(self.run_pool([status(slots=0), status(rate_limit=60, rate_used=58),
                                        status(rate_limit=60, rate_used=52), packet("a"), packet("b"),
                                        status(key_remaining=1), packet("c"), status(key_remaining=0)]), 3)
        self.assertEqual(self.waits, [60, 60, 4, 4])

    def test_mid_batch_capacity_change_cannot_lose_first_claim(self):
        self.assertEqual(self.run_pool([status(), packet("a"), {"status": "busy"}, status(key_remaining=0)]), 1)
        self.worker.step.assert_called_once_with(packet("a"))

    def test_one_key_step_available_when_other_pending_read_cannot_be_resumed(self):
        self.assertEqual(self.run_pool([status(key_remaining=1, unconfirmed=1), packet("a"), packet("b"),
                                        {"released": True}, status(key_remaining=0)]), 1)
        self.worker.step.assert_called_once_with(packet("a"))

    def test_concurrent_model_denial_takes_priority_over_temporary_quota(self):
        def step(p):
            if p["resident_id"] == "a":
                raise runner.Capacity()
            raise runner.Stop("denied")
        self.worker.step.side_effect = step
        with self.assertRaisesRegex(runner.Stop, "denied"):
            self.run_pool([status(slots=2), packet("a"), packet("b")])
        self.assertEqual(self.waits, [])

    def test_expired_duplicate_is_never_sent_to_the_model_twice(self):
        with self.assertRaises(runner.Stop):
            self.run_pool([status(slots=2), packet("a"), packet("a"), {"released": True}, {"released": True}])
        self.worker.step.assert_not_called()

    def test_failed_claim_releases_others_before_cooldown(self):
        self.assertEqual(self.run_pool([status(), packet("a"), runner.Disconnected(), {"released": True},
                                        status(key_remaining=0)]), 0)
        self.worker.step.assert_not_called()
        self.assertEqual(self.service.call.call_args_list[3].args[0], "life_yield")
        self.assertEqual(self.waits, [300])

    def test_command_is_opt_in_for_continuous_life_only(self):
        args = ["--url", "http://localhost", "--key", "test", "--model-url", "http://localhost", "--model", "x"]
        self.assertEqual(runner.read_options(args).workers, 1)
        self.assertEqual(runner.read_options([*args, "--life", "--continuous", "--workers", "48"]).workers, 48)
        for extra in [[], ["--life"], ["--life", "--continuous", "--resident", "one"]]:
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                runner.read_options([*args, *extra, "--workers", "3"])
