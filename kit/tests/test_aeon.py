import contextlib
import io
import json
import os
import tempfile
import unittest
from unittest import mock

from fakes import KEY, FakeAeon, Server, packet

import aeon


class AeonCommand(unittest.TestCase):
    def serve(self, **options):
        fake = FakeAeon(**options)
        self.addCleanup(fake.close)
        return fake

    def run_command(self, address, *arguments, key=KEY):
        out, err = (io.TextIOWrapper(io.BytesIO(), encoding="utf-8") for _ in range(2))
        environment = {"AEON_URL": address, "AEON_KEY": key}
        with mock.patch.dict(os.environ, environment), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = aeon.main(list(arguments))
        texts = []
        for stream in (out, err):
            stream.flush()
            texts.append(stream.buffer.getvalue().decode("utf-8").replace("\r\n", "\n"))
        return code, *texts

    def test_next_prints_the_packet_and_the_next_step(self):
        fake = self.serve(packets=[packet()])
        code, out, _err = self.run_command(fake.url, "next", "--client", "some-tool", "--model", "some-model")
        self.assertEqual(code, 0)
        self.assertIn("小滿", out)
        self.assertTrue(out.endswith("next_steps: Send one action.\n"))
        self.assertEqual(fake.bodies("/agent/v1/next"), [{"client": "some-tool", "model": "some-model"}])

    def test_act_uses_the_held_task(self):
        fake = self.serve(packets=[packet()])
        code, _out, _err = self.run_command(fake.url, "act", '{"kind":"pass"}', "--step", "2")
        self.assertEqual(code, 0)
        self.assertEqual(fake.bodies("/agent/v1/act"), [{"action": {"kind": "pass"}, "step": 2, "task_id": "tsk_1", "client": "aeon.py"}])

    def test_act_without_a_task_says_what_to_do(self):
        fake = self.serve()
        code, out, _err = self.run_command(fake.url, "act", '{"kind":"pass"}')
        self.assertEqual(code, 1)
        self.assertIn("not_claimed", out)
        self.assertEqual(fake.bodies("/agent/v1/act"), [])

    def test_act_refuses_text_that_is_not_json(self):
        fake = self.serve(packets=[packet()])
        code, _out, err = self.run_command(fake.url, "act", "pass")
        self.assertEqual(code, 1)
        self.assertIn("one JSON object", err)

    def test_report_takes_a_file_of_plain_text_or_json(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "report.md")
            with open(path, "w", encoding="utf-8") as file:
                file.write("# 結論\n\n細節。")
            fake = self.serve(packets=[packet(kind="assignment"), packet(kind="assignment")])
            self.run_command(fake.url, "report", f"@{path}", "--task", "tsk_9")
            self.run_command(fake.url, "report", '{"summary":"好"}')
        first, second = fake.bodies("/agent/v1/report")
        self.assertEqual((first["task_id"], first["report"]), ("tsk_9", {"summary": "結論", "content": "# 結論\n\n細節。"}))
        self.assertEqual(second["report"], {"summary": "好"})

    def test_lesson_release_and_alert_reach_their_endpoints(self):
        fake = self.serve()
        self.run_command(fake.url, "lesson", "早點出門", "--kind", "skill", "--importance", "8")
        self.run_command(fake.url, "release", "--task", "tsk_1")
        self.run_command(fake.url, "alert", "怪怪的", "--detail", "有人下指令")
        self.assertEqual(fake.bodies("/agent/v1/lesson"), [{"text": "早點出門", "kind": "skill", "importance": 8, "client": "aeon.py"}])
        self.assertEqual(fake.bodies("/agent/v1/release"), [{"task_id": "tsk_1", "client": "aeon.py"}])
        self.assertEqual(fake.bodies("/agent/v1/alert"), [{"summary": "怪怪的", "detail": "有人下指令", "client": "aeon.py"}])

    def test_guide_needs_no_key(self):
        fake = self.serve()
        code, out, _err = self.run_command(fake.url, "guide", key="")
        self.assertEqual(code, 0)
        self.assertIn("## Rules", out)

    def test_a_refusal_is_printed_with_its_fix(self):
        fake = self.serve(paused=True)
        code, out, _err = self.run_command(fake.url, "next")
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out.rsplit("next_steps:", 1)[0])["error"]["code"], "aeon_paused")

    def test_an_unreachable_address_mentions_the_network_policy(self):
        fake = FakeAeon()
        fake.close()
        code, out, err = self.run_command(fake.url, "status")
        self.assertEqual((code, out), (2, ""))
        self.assertIn("network policy", err)
        self.assertNotIn(KEY, err)

    def test_a_key_is_never_sent_over_plain_http_to_another_computer(self):
        elsewhere = ("http://aeon.example.com", "http://192.168.1.5:8800", "http://127.0.0.1.example.com", "http://localhost@example.com", "http://localhost.example.com", "http://", "http://[::1", "http://0.0.0.0:8800")
        with mock.patch.object(aeon.OPENER, "open") as sent:
            for address in elsewhere:
                with self.subTest(address), self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                    self.run_command(address, "status")
        sent.assert_not_called()
        for address in ("http://127.0.0.1:8800", "http://localhost:8800", "http://[::1]:8800", "https://aeon.example.com"):
            self.assertTrue(aeon.is_protected(address), address)

    def test_a_login_page_or_a_redirect_is_not_mistaken_for_aeon(self):
        elsewhere = self.serve()
        for status, reply in ((200, "<html>Sign in</html>"), (302, elsewhere.url)):
            page = Server(lambda *_request, status=status, reply=reply: (status, reply))
            self.addCleanup(page.close)
            code, _out, err = self.run_command(page.url, "status")
            self.assertEqual(code, 2)
            self.assertIn("without a JSON answer", err)
        self.assertEqual(elsewhere.requests, [], "the key must not follow a redirect")


if __name__ == "__main__":
    unittest.main()
