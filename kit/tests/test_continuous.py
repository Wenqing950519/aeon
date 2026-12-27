import unittest
from unittest.mock import Mock, patch

import runner


class Continuous(unittest.TestCase):
    def test_rotates_without_work_after_quota_returns_and_waits_for_rest(self):
        service = Mock()
        status = {"life": {"ready": 1, "unconfirmed": 0, "key_remaining": 4}, "aeon": {"paused": False}}
        asleep = {"life": {"ready": 0, "unconfirmed": 0, "key_remaining": 4}, "aeon": {"paused": False}}
        service.call.side_effect = [asleep, status, {"status":"ok"}, status, {"status":"ok"}, status, {"status":"ok"}]
        worker = runner.LifeRunner(service, Mock(), Mock())
        worker.step = Mock(side_effect=[runner.Capacity(), None, None])
        waits = []
        self.assertEqual(worker.continuous(2, None, 5, waits.append), 2)
        self.assertEqual(worker.step.call_count, 3)
        self.assertEqual(waits, [60, 300, 5])
        requests = [c.args[1] for c in service.call.call_args_list if c.args[0] == "life_next"]
        self.assertEqual(len({r["request_id"] for r in requests}), 1)
        self.assertTrue(all(r["max_steps"] == 2 for r in requests))

    def test_never_spends_when_paused_or_unfunded(self):
        service, model, said = Mock(), Mock(), []
        service.call.side_effect = [{"life": {"key_remaining": 2, "ready": 2}, "aeon": {"paused": True}},
                                    {"life": {"key_remaining": 0, "ready": 2}, "aeon": {"paused": False}}]
        wait = Mock()
        self.assertEqual(runner.LifeRunner(service, model, said.append).continuous(None, None, 5, wait), 0)
        wait.assert_called_once_with(60)
        model.ask.assert_not_called()
        self.assertEqual(said, ["這條連線的次數用完了。還要用的話，到紀元的「連線」再建立一條。"])

    def test_capacity_errors_are_distinct_from_bad_credentials(self):
        model = runner.Model("https://model.example.org", "test", None, 2)
        with patch.object(runner, "request_json", side_effect=[(402, {}), (401, {})]):
            with self.assertRaises(runner.Capacity):
                model.ask([])
            with self.assertRaises(runner.Stop) as error:
                model.ask([])
            self.assertNotIsInstance(error.exception, runner.Capacity)

    def test_bounded_and_continuous_modes_are_distinct(self):
        args = ["--url", "http://localhost", "--key", "unit", "--model-url", "http://localhost", "--model", "test", "--life"]
        self.assertEqual(runner.read_options(args).max_steps, 10)
        self.assertIsNone(runner.read_options([*args, "--continuous"]).max_steps)
