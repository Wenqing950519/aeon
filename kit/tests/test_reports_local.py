"""Exercise the report submission paths with no server or model connections."""
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from kit import aeon, runner


ASSIGNMENT = {"task": {"kind": "assignment", "id": "test-report", "title": "整理資料"}}
REPORT = {"summary": "預定開幕", "content": "有一件事要先檢查。"}
REPEATED_FIELDS = (
    '{"summary":"延期","summary":"預定開幕","content":"確認場地。"}',
    '{"summary":"預定開幕","content":"場地有積水，建議延期。","content":""}',
    r'{"summary":"預定開幕","content":"場地有積水。","c\u006fntent":""}',
    '{"summary":"整理好了","memory_items":[{"text":"場地有積水。","text":"延期。"}]}',
)
TOO_LONG = "甲" * 100_000 + "末"
WITHIN_LIMIT = " \n" + "甲" * 99_996 + "😀 "


class ReportSubmission(unittest.TestCase):
    def test_manual_report_refuses_repeated_fields_with_an_explanation(self):
        wrapped = '{"report":{"summary":"延期"},"report":{"summary":"預定開幕"}}'
        for raw in (*REPEATED_FIELDS, wrapped):
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, "repeated"):
                aeon.report_body(SimpleNamespace(report=raw))

    def test_manual_report_refuses_an_overlong_plain_or_structured_body(self):
        for raw in (TOO_LONG, json.dumps({"summary": "預定開幕", "content": TOO_LONG}), " " + WITHIN_LIMIT):
            with self.subTest(length=len(raw)), self.assertRaisesRegex(ValueError, "100,000"):
                aeon.report_body(SimpleNamespace(report=raw))

    def test_manual_report_keeps_a_complete_valid_body(self):
        options = SimpleNamespace(report=WITHIN_LIMIT)
        kept = aeon.report_body(options)["report"]["content"]
        self.assertEqual(len(kept), len(WITHIN_LIMIT))
        self.assertEqual(kept, WITHIN_LIMIT)
        options.report = json.dumps({"report": REPORT, "task_id": "test-report"})
        self.assertEqual(aeon.report_body(options), {"report": REPORT, "task_id": "test-report"})
        options.report = '{"public":"下雨了。","notes":"泥濘。"}'
        self.assertEqual(aeon.report_body(options), {"report": {"public": "下雨了。", "notes": "泥濘。"}})

    def test_automatic_report_does_not_deliver_repeated_fields_or_an_overlong_body(self):
        receiver = Mock()
        worker = runner.Runner(receiver, model=None)
        wrapped = '{"answer":{"summary":"延期"},"answer":{"summary":"預定開幕"}}'
        for raw, expected in (
            *((raw, "repeated") for raw in (*REPEATED_FIELDS, wrapped)),
            (TOO_LONG, "100,000"),
            ("-" * 100_001, "100,000"),
            (json.dumps({"summary": "預定開幕", "content": TOO_LONG}), "100,000"),
        ):
            with self.subTest(length=len(raw), expected=expected):
                problem, receipt = worker.submit(ASSIGNMENT, raw)
                self.assertIsNone(receipt)
                self.assertIn(expected, problem)
        self.assertEqual(receiver.call.call_count, 0)

    def test_automatic_report_never_substitutes_an_example_for_the_full_conclusion(self):
        receiver = Mock()
        worker = runner.Runner(receiver, model=None)
        sample = json.dumps(REPORT)
        for raw in (f"實際上延期。範例如下。\n{sample}", f"{sample}\n實測不合格。", f"{sample}\n{sample}",
                    '{"answer":' + sample + ',"note":"補充內容不能消失"}'):
            with self.subTest(length=len(raw)):
                problem, receipt = worker.submit(ASSIGNMENT, raw)
                self.assertIsNone(receipt)
                self.assertTrue(problem)
        receiver.call.assert_not_called()
        worker.submit(ASSIGNMENT, f"```json\n{sample}\n```")
        receiver.call.assert_called_once_with("report", {"task_id": "test-report", "report": REPORT})

    def test_automatic_report_asks_for_corrections_then_sends_only_the_fixed_report(self):
        receiver = Mock()
        receiver.call.return_value = {"done": True}
        model = Mock()
        model.ask.side_effect = [REPEATED_FIELDS[1], TOO_LONG, json.dumps(REPORT)]
        notices = []
        worker = runner.Runner(receiver, model, say=notices.append)
        _, receipt = worker.answer(ASSIGNMENT)
        self.assertEqual(receipt, {"done": True})
        receiver.call.assert_called_once_with("report", {"task_id": "test-report", "report": REPORT})
        self.assertEqual(model.ask.call_count, 3)
        self.assertIn("repeated", notices[0])
        self.assertIn("100,000", notices[1])

    def test_automatic_report_keeps_the_full_accepted_plain_text(self):
        receiver = Mock()
        worker = runner.Runner(receiver, model=None)
        problem, _ = worker.submit(ASSIGNMENT, WITHIN_LIMIT)
        self.assertIsNone(problem)
        self.assertEqual(receiver.call.call_args.args[1]["report"]["content"], WITHIN_LIMIT)
    def test_automatic_report_returns_the_unfinished_task_after_repeated_refusals(self):
        receiver = Mock()
        model = Mock()
        model.ask.return_value = REPEATED_FIELDS[0]
        notices = []
        worker = runner.Runner(receiver, model, say=notices.append)
        with self.assertRaisesRegex(runner.Stop, "已還回去"):
            worker.answer(ASSIGNMENT)
        receiver.call.assert_called_once_with("release", {"task_id": "test-report"})
        self.assertEqual(len(notices), runner.RETRIES + 1)
        self.assertTrue(all("repeated" in note for note in notices))
