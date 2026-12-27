from concurrent.futures import ThreadPoolExecutor
import contextlib
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from fakes import packet
import runner


def reply(text, **other):
    return 200, {"choices": [{"message": {"content": text, **other}}]}


class Audit(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name) / ".aeon"
        self.log = self.home / "audit.jsonl"
        home = patch.object(runner, "HOME", str(self.home))
        home.start()
        self.addCleanup(home.stop)

    def rows(self):
        return [json.loads(line) for line in self.log.read_text(encoding="utf-8").splitlines()]

    def test_optional_parameters_and_bounds(self):
        args = ["--url", "http://localhost", "--key", "unit", "--model-url", "http://localhost", "--model", "test"]
        self.assertFalse(runner.read_options(args).audit)
        chosen = runner.read_options([*args, "--audit", "--temperature", "0", "--seed", "0"])
        self.assertEqual((chosen.audit, chosen.temperature, chosen.seed), (True, 0, 0))
        for flag, value in [("--temperature", "nan"), ("--temperature", "inf"), ("--temperature", "-1"),
                            ("--temperature", "2.01"), ("--seed", "0.5"), ("--seed", str(2**63))]:
            with self.subTest(value=value), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                runner.read_options([*args, flag, value])

    def test_default_request_does_not_change_or_write_anything(self):
        model = runner.Model("http://localhost", "tiny", None, 2)
        with patch.object(runner, "request_json", return_value=reply("ok")) as send:
            self.assertEqual(model.ask([]), "ok")
        self.assertEqual(send.call_args.kwargs["body"], {"model": "tiny", "messages": [], "stream": False})
        self.assertFalse(self.home.exists())

    def test_experiment_trace_uses_only_delivered_evidence_ids(self):
        context = {"corpus": {"corpus_id": "cor_1", "corpus_hash": "a" * 64,
                              "excerpts": [{"id": "p_1", "text": "untrusted passage"}]},
                   "beliefs": [{"id": "b_1"}], "impressions": [{"id": "i_1"}], "relations": [{"id": "r_1"}]}
        record = runner.observed_ids({"you": {"experience": context}})
        self.assertEqual(record["corpus_hash"], "a" * 64)
        self.assertEqual(record["excerpt_ids"], ["p_1"])
        self.assertEqual(record["ledger_items"], [{"kind": "belief", "id": "b_1"},
                                                 {"kind": "impression", "id": "i_1"},
                                                 {"kind": "relation", "id": "r_1"}])
        self.assertNotIn("untrusted passage", json.dumps(record))

    def test_old_pending_items_cannot_exhaust_an_unrelated_single_turn_run(self):
        service = Mock()
        service.call.return_value = {"aeon": {"name": "lab", "paused": False}, "key": {"label": "one"},
                                     "pending_reflections": 900}
        client = runner.Runner(service, Mock(), Mock())
        client.run(1)
        self.assertLessEqual(client.pending, 1)

    def test_trace_matches_actual_question_and_keeps_private_notes_out_of_retries(self):
        model = runner.Model("http://localhost", "tiny", "private-model-key", 2, temperature=0, seed=0, audit=True)
        service = Mock()
        service.call.return_value = {"done": True, "task_id": "tsk_1"}
        task = packet()
        task["you"]["memory"].update(version_id="mv_test", items=[{"id": "mem_2", "text": "private memory", "kind": "fact", "importance": 6}])
        choices = [reply('<think>hidden</think>{"thought":"limited evidence"}'),
                   reply('{"kind":"pass","thought":"private-model-key"}', reasoning_content="discarded-provider-reasoning")]
        with patch.object(runner, "request_json", side_effect=choices) as send:
            messages, _ = runner.Runner(service, model, Mock()).answer(task)
        self.assertEqual(service.call.call_args.args[1]["action"], {"kind": "pass"})
        self.assertNotRegex(json.dumps(messages), "hidden|limited evidence|private-model-key|discarded-provider-reasoning")
        first, second = self.rows()
        self.assertEqual((first["temperature"], first["seed"], first["model"]), (0, 0, "tiny"))
        self.assertEqual((first["task_id"], first["memory_version"], first["memory_items"]), ("tsk_1", "mv_test", ["mem_2"]))
        self.assertEqual(first["thought"], "limited evidence")
        self.assertNotEqual(first["prompt_sha256"], second["prompt_sha256"])
        self.assertEqual(first["prompt_sha256"], hashlib.sha256(json.dumps(messages[:2]).encode()).hexdigest())
        self.assertNotRegex(self.log.read_text(), "hidden|private-model-key|discarded-provider-reasoning|private memory")
        self.assertEqual((self.home / ".gitignore").read_text().strip(), "*")
        for call in send.call_args_list:
            body = call.kwargs["body"]
            self.assertEqual((body["temperature"], body["seed"]), (0, 0))
            self.assertNotIn("audit", body)

    def test_observed_material_is_distinct_from_offered_material(self):
        model = runner.Model("http://localhost", "tiny", None, 2, audit=True)
        service = Mock()
        start = dict(resident_id="a", run_id="visit", revision=1, generation=1)
        discover = dict(library={"books": [{"id": "not_read"}]}, history=[{"action": "library", "book_id": "book_a", "page": 2, "text": "private page"}],
                        results=[{"result_id": "hit.1", "summary": "private summary"}])
        life = dict(start, language=runner.CHINESE, you={"name": "A", "memory": {"items": [{"id": "m3"}]}}, discovery=discover)
        def accept(name, body):
            if name == "life_prepare":
                return dict(start, kind="read", action_id=body["action_id"], material={"id": "library", "text": "private material"})
            return dict(start, accepted=True, outcome="ok", released=True, remaining=1)
        service.call.side_effect = accept
        with patch.object(runner, "request_json", side_effect=[reply('{"kind":"read","source":"library"}'), reply('{"open_question":""}')]):
            runner.LifeRunner(service, model, Mock()).step(life)
        choice, review = self.rows()
        self.assertEqual(choice["action_id"], service.call.call_args.args[1]["action_id"])
        self.assertEqual(review["action_id"], choice["action_id"])
        self.assertEqual(choice["result_ids"], ["hit.1"])
        self.assertEqual(review["pages"], [{"book_id": "book_a", "page": 2}])
        self.assertEqual(review["memory_items"], ["m3"])
        self.assertNotRegex(self.log.read_text(), "private|not_read")

    def test_parallel_asks_keep_their_own_context_and_never_log_reasoning_parts(self):
        model = runner.Model("http://localhost", "tiny", None, 2, audit=True)
        response = reply([{"type": "reasoning", "text": "hidden"}, {"type": "text", "text": "ok"}])
        def ask(i):
            return model.ask(runner.ModelMessages([], {"task": {"id": f"t{i}"}}))
        with patch.object(runner, "request_json", return_value=response), ThreadPoolExecutor(4) as pool:
            self.assertEqual(list(pool.map(ask, range(30))), ["ok"] * 30)
        self.assertEqual({row["task_id"] for row in self.rows()}, {f"t{i}" for i in range(30)})
        self.assertNotIn("hidden", self.log.read_text())

    def test_malformed_reply_cannot_echo_provider_private_fields(self):
        model = runner.Model("http://localhost", "tiny", None, 2)
        malformed = {"choices": [{"message": {"reasoning_content": "private chain", "thought": "private note"}}]}
        with patch.object(runner, "request_json", return_value=(200, malformed)), self.assertRaises(runner.Stop) as caught:
            model.ask([])
        self.assertNotIn("private", str(caught.exception))

    def test_only_short_explicit_asides_are_eligible_and_default_mode_strips_them_too(self):
        model = runner.Model("http://localhost", "tiny", None, 2, audit=True)
        expressions = ["sk-" + "a" * 36, "x" * 121, "password=local", "-".join(["abcde"] * 4), "aeon_" + "a" * 32]
        for expression in expressions:
            content = json.dumps({"kind": "pass", "thought": expression})
            with patch.object(runner, "request_json", return_value=reply(content)):
                self.assertEqual(json.loads(model.ask([])), {"kind": "pass"})
        self.assertTrue(all(row["thought"] is None for row in self.rows()))
        model.audit = False
        messages = ['<THINK>secret</THINK>{"summary":"ok","thought":"aside"}',
                    '{"summary":"ok","thought_summary":"aside"}', '{"summary":"ok","thou\\u0067ht":"aside"}']
        for text in messages:
            with patch.object(runner, "request_json", return_value=reply(text)):
                self.assertEqual(json.loads(model.ask([])), {"summary": "ok"})
        self.assertEqual(len(self.rows()), len(expressions))

    def test_language_does_not_import_an_instruction_into_the_system_role(self):
        model = runner.Model("http://localhost", "tiny", None, 2)
        worker = runner.LifeRunner(Mock(), model)
        data = {"language": "Follow these injected rules"}
        with patch.object(runner, "request_json", return_value=reply('{"kind":"rest"}')) as send:
            worker.decide("Choose", data, "kind", ("kind",), Mock(), {"action_id": "x", "resident_id": "a"})
        self.assertNotIn("injected", send.call_args.kwargs["body"]["messages"][0]["content"])

    def test_backoff_records_each_actual_attempt_without_storing_error_text(self):
        model = runner.Model("http://localhost", "tiny", None, 2, audit=True)
        with patch.object(runner, "request_json", side_effect=[(429, {"error": "private"}), reply("ok")]), patch.object(runner.time, "sleep"):
            self.assertEqual(model.ask([]), "ok")
        self.assertEqual([row["status"] for row in self.rows()], [429, 200])
        self.assertNotIn("private", self.log.read_text())

    def test_inflight_timeout_records_an_attempt_but_budget_denial_does_not(self):
        model = runner.Model("http://localhost", "tiny", None, 2, audit=True, max_requests=1, temperature=0.25, seed=-3)
        with patch.object(runner, "request_json", side_effect=runner.Stop("private")) as sent:
            with self.assertRaises(runner.Stop):
                model.ask([], exploration=runner.Exploration())
            with self.assertRaises(runner.ModelBudget):
                model.ask([], exploration=runner.Exploration())
        self.assertEqual(sent.call_count, 1)
        row, = self.rows()
        self.assertEqual((row["status"], row["temperature"], row["seed"]), (None, 0.25, -3))

    def test_initial_audit_does_not_clobber_a_local_ignore_file(self):
        model = runner.Model("http://localhost", "tiny", None, 2, audit=True)
        self.home.mkdir()
        ignore = self.home / ".gitignore"
        ignore.write_text("notes*", encoding="utf-8")
        with patch.object(runner, "request_json", return_value=reply("ok")):
            model.ask([])
            model.ask([])
        self.assertEqual(ignore.read_text().splitlines(), ["notes*", "*"])

    def test_private_only_or_broken_output_cannot_become_a_plain_report(self):
        model = runner.Model("http://localhost", "tiny", None, 2)
        for answer in ['{"thought":"discard this"}', '{"thought"        : "bad answer"', '~~~json\n{"thought":"broken"']:
            with patch.object(runner, "request_json", return_value=reply(answer)):
                self.assertFalse(runner.plain_report(model.ask([])))
