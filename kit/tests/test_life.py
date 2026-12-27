import contextlib
import io
import json
import os
import unittest
from unittest.mock import Mock, patch

from fakes import FakeModel
import runner


class DailyLife(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.log = []
        self.packet = dict(status="ok", you={"name": "澄", "persona": ""}, resident_id="person", language="Traditional Chinese",
                           run_id="run", revision=4, generation=2, remaining=5,
                           web_question="週末還開嗎？", evidence=[{"observed": "放假一天"}],
                           preferences=[{"context": "normal", "support": 2, "counter": 1}],
                           notices=[{"text": "夜間開放", "available": ["library"]}])

    def service(self, op, body=None):
        self.calls.append((op, body))
        common = dict(resident_id="person", run_id="run", generation=2)
        if op == "life_next":
            return self.packet
        if op == "status":
            return {"life": self.life}
        if op == "life_prepare":
            return dict(common, revision=5, action_id=body["action_id"], material={"text": "只在週五"}, kind="read")
        if op == "life_commit":
            return dict(common, accepted=True, revision=6, remaining=4, outcome="ok", released=False)
        return {"released": True}

    def execute(self, texts):
        model = FakeModel(texts)
        self.addCleanup(model.close)
        self.model = model
        client = runner.Model(model.url, "text", None, 5)
        aeon = Mock(call=self.service)
        return runner.LifeRunner(aeon, client, self.log.append).run(1, "visit", None)

    def test_two_stage_decision_and_review_have_different_inputs(self):
        self.execute(['{"kind":"read","source":"library","intent":"幾點關門？","reason":"我想去看書。"}',
                      '{"open_question":"雨天也開嗎？","lesson":{"text":"只在週五。"}}'])
        self.assertEqual([op for op, _ in self.calls], ["life_next", "life_prepare", "life_commit", "life_yield"])
        first, review = self.model.conversation(0), self.model.conversation(1)
        self.assertNotIn("只在週五", first)
        self.assertIn("放假一天", first)
        self.assertIn("support", first)
        self.assertIn("只在週五", review)
        post = self.calls[2][1]
        self.assertEqual(post["action_id"], self.calls[1][1]["action_id"])
        self.assertEqual(post["base_revision"], 5)
        self.assertEqual(post["result"]["open_question"], "雨天也開嗎？")
        self.assertEqual(self.calls[0][1]["capabilities"], ["offline"])

    def test_the_model_reads_and_writes_the_language_of_the_resident(self):
        self.packet["notices"] = [{"id": "n1", "text": "河岸圖書館試辦夜讀。", "available": ["library"], "titles": ["開放時間"]}]
        answers = ['{"kind":"read","source":"library","intent":"幾點關門？","reason":"我想去看書。"}', '{"open_question":"雨天也開嗎？"}']
        self.execute(list(answers))
        for index in (0, 1):
            self.assertIn("Write your own text in Traditional Chinese.", self.model.conversation(index))
            self.assertIn("河岸圖書館試辦夜讀。", self.model.conversation(index))
            self.assertNotIn("English", self.model.conversation(index))
        self.packet["language"] = "the language of the persona"
        self.execute(list(answers))
        self.assertIn("Write your own text in the language of the persona.", self.model.conversation(0))
        self.assertIn("The riverside library is introducing evening reading hours.", self.model.conversation(0))
        self.assertNotIn("河岸圖書館", self.model.conversation(0))

    def test_a_goal_that_follows_from_a_question_is_told_in_the_language_of_the_rest(self):
        self.packet["language"] = "the language of the persona"
        for sentence in ("帶著這個問題去看「平日收件服務欄」：Is it open on Sunday?", "查閱「平日收件服務欄」來追查問題Is it open on Sunday?"):
            self.packet["growth"] = {"goal": {"text": sentence, "target": "dropbox"}, "interests": [], "history": []}
            self.execute(['{"kind":"rest"}', '{"open_question":""}'])
            self.assertIn("Go to Weekday drop-off with this question: Is it open on Sunday?", self.model.conversation(0))
            self.assertNotIn("平日收件", self.model.conversation(0))

    def test_the_person_who_runs_it_reads_what_happened(self):
        self.execute(['{"kind":"read","source":"library","intent":"幾點關門？","reason":"我想去看書。"}', '{"open_question":"雨天也開嗎？"}'])
        self.assertEqual(self.log, ["澄走了一步，紀元存好了，還剩 4 步。", "  還想弄清楚：雨天也開嗎？", "這次走了 1 步，達到這次的上限。"])
        self.log.clear()
        self.packet = {"status": "closed"}
        self.execute([])
        self.assertEqual(self.log, ["居民還沒有開始活動。這次走了 0 步。"])

    def test_the_person_reads_what_ran_out_and_where_to_go_on(self):
        self.packet = {"status": "budget_end"}
        for left, said in ((0, "這條連線的次數用完了。還要用的話，到紀元的「連線」再建立一條。這次走了 0 步。"),
                           (3, "步數用完了。居民的步數在他的頁面可以再給。這次走了 0 步。"),
                           (None, "步數用完了。居民的步數在他的頁面可以再給。這次走了 0 步。")):
            self.life = {"key_remaining": left}
            self.log.clear()
            self.execute([])
            self.assertEqual(self.log, [said])

    def test_lost_web_observation_cannot_be_fabricated(self):
        self.packet["pending"] = {"kind": "web", "action_id": "old", "can_resume": False, "intent": "天氣呢？"}
        self.execute([])
        self.assertEqual(self.model.requests, [])
        self.assertEqual(self.calls[1][1]["result"], {"outcome": "unknown"})
        self.assertNotIn("observed", json.dumps(self.calls[1][1]))

    def test_no_work_makes_no_calls_to_model(self):
        self.packet = {"status": "resting"}
        self.execute([])
        self.assertEqual(self.model.requests, [])
        self.assertEqual(len(self.calls), 1)

    def test_correct_only_the_refused_phase_and_retry_a_lost_receipt_verbatim(self):
        original = self.service
        attempts = {"life_prepare": 0, "life_commit": 0}

        def intermittent(op, body):
            response = original(op, body)
            if op in attempts:
                attempts[op] += 1
                if attempts[op] == 1:
                    field = "source" if op == "life_prepare" else "open_question"
                    raise runner.Refused({"code": "invalid_input", "message": "Please correct " + field})
                if op == "life_commit" and attempts[op] == 2:
                    raise runner.Disconnected()
            return response

        self.service = intermittent
        self.assertEqual(self.execute(['{"kind":"read","source":"unknown"}',
                                       '{"kind":"read","source":"library","intent":"雨天呢？","reason":"確認時間。"}',
                                       '{"open_question":"只在週五","lesson":{"text":"只在週五"}}',
                                       '{"open_question":"週五下雨時也開放嗎？"}']), 1)
        self.assertIn("Please correct source", self.model.conversation(1))
        self.assertIn("Please correct open_question", self.model.conversation(3))
        self.assertEqual(len(self.model.requests), 4)
        self.assertEqual(attempts, {"life_prepare": 2, "life_commit": 3})
        self.assertEqual(self.calls[-2], self.calls[-3])
        self.assertEqual(self.calls[-2][1]["action_id"], self.calls[2][1]["action_id"])

    def test_subscription_or_permission_failure_never_restarts_the_decision(self):
        original = self.service

        def blocked(op, body):
            value = original(op, body)
            if op == "life_prepare":
                raise runner.Refused({"code": "life_scope"})
            return value

        self.service = blocked
        with self.assertRaises(runner.Refused):
            self.execute(['{"kind":"read","source":"library"}'])
        self.assertEqual([op for op, _ in self.calls], ["life_next", "life_prepare", "life_yield"])
        self.assertEqual(len(self.model.requests), 1)

    def test_model_cannot_receive_the_aeon_credential_or_unbounded_step_limits(self):
        with patch.dict(os.environ, {"AEON_KEY": "private", "AEON_URL": "https://aeon.example.org"}):
            for more in [["--model-key-env", "AEON_KEY"], ["--max-steps", "10001"]]:
                err = io.StringIO()
                with self.assertRaises(SystemExit), contextlib.redirect_stderr(err):
                    runner.read_options(["--life", "--model-url", "https://model.example.org", "--model", "tiny", *more])
                self.assertNotIn("private", err.getvalue())

    def test_invalid_model_output_leaves_the_resident_free(self):
        with self.assertRaises(runner.Stop):
            self.execute(["bad", "bad", "bad"])
        self.assertEqual([op for op, _ in self.calls], ["life_next", "life_yield"])

    def test_resumes_pending_material_without_making_a_new_choice(self):
        self.packet["pending"] = {"action_id": "old", "can_resume": True, "kind": "read", "intent": "圖書館呢？"}
        self.execute(['{"open_question":"是否有例外？"}'])
        self.assertEqual(len(self.model.requests), 1)
        self.assertEqual(self.calls[1][1]["action_id"], "old")
        self.assertTrue(self.calls[1][1]["resume"])
        self.assertIn("只在週五", self.model.conversation(0))
