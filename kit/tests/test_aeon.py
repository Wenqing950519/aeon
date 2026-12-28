import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

from fakes import CODE, KEY, FakeAeon, Server, packet, refusal

import aeon


class AeonCommand(unittest.TestCase):
    def test_a_reflection_waits_for_the_result_and_targets_its_original_task(self):
        fake = self.serve(packets=[packet(), packet("tsk_2")], settled=False)
        for task_id in ("tsk_1", "tsk_2"):
            code, out, _ = self.run_command(fake.url, "act", '{"kind":"pass"}', "--reflect", "--task", task_id)
            self.assertEqual(code, 0)
            self.assertTrue(json.loads(out)["reflection_pending"])
        self.assertIsNone(json.loads(self.run_command(fake.url, "next", "--reflection")[1])["reflection"])
        fake.settled = True
        for response in (["結果已確認。"], ["--skip"]):
            review = json.loads(self.run_command(fake.url, "next", "--reflection")[1])["reflection"]
            task_id = review["packet"]["task"]["id"]
            self.assertEqual(self.run_command(fake.url, "lesson", "--reflection", "--task", task_id, *response)[0], 0)
        self.assertEqual(fake.bodies("/agent/v1/lesson"), [
            {"client": "aeon.py", "task_id": "tsk_1", "reflection": True, "text": "結果已確認。"},
            {"client": "aeon.py", "task_id": "tsk_2", "reflection": True, "skip": True},
        ])

    def test_a_reflection_does_not_fall_back_to_the_last_task_or_erase_a_lesson(self):
        fake = self.serve()
        for args in (["--reflection", "--skip"], ["--skip"], ["--task", "tsk_1", "--reflection", "--skip", "text"], []):
            self.assertEqual(self.run_command(fake.url, "lesson", *args)[0], aeon.REFUSED)
        self.assertEqual(fake.bodies("/agent/v1/lesson"), [])

    def test_an_older_connection_can_have_a_settled_result_but_no_new_task(self):
        self.keep_in_a_new_folder()
        fake = self.serve()
        fake.invite("othercode", "aeon_other-key", name="另一條", packets=[packet("tsk_2")])
        for code in (CODE, "othercode"):
            self.run_command(fake.url, "connect", code, key="")
        self.run_command("", "next", key="")
        self.run_command("", "act", '{"kind":"pass"}', key="")
        review = {"packet": packet(), "settlement": {"round": 1}}
        with mock.patch.object(aeon, "call", side_effect=[(200, {"reflection": item, "task": None}) for item in (None, review)]):
            self.assertEqual(json.loads(self.run_command("", "next", "--reflection", key="")[1])["reflection"], review)
        with mock.patch.object(aeon, "call", return_value=(200, {"accepted": True})) as send:
            self.run_command("", "lesson", "--reflection", "--task", "tsk_1", "已確認", key="")
            self.assertEqual(send.call_args.args[1], KEY)
            self.run_command("", "act", '{"kind":"pass"}', key="")
            self.assertEqual(send.call_args.args[3]["task_id"], "tsk_2", "reading an older result must not redirect an action retry")

    def test_daily_commands_send_only_explicit_step_data(self):
        server = self.serve()
        for operation in ("life_next", "life_prepare", "life_commit", "life_yield"):
            code, text, _ = self.run_command(server.url, operation, '{"request_id":"visit"}')
            self.assertEqual(code, 0)
            self.assertNotIn(KEY, text)
            self.assertEqual(server.bodies("/agent/v1/" + operation), [{"request_id": "visit", "client": "aeon.py"}])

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

    def keep_in_a_new_folder(self):
        """Where connect saves the key during one test, never next to the real file."""
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        home = os.path.join(folder.name, ".aeon")
        for name, value in (("HOME", home), ("KEY_FILE", os.path.join(home, "key.json"))):
            patch = mock.patch.object(aeon, name, value)
            patch.start()
            self.addCleanup(patch.stop)
        return home

    def test_a_code_is_traded_once_and_the_key_is_kept_but_never_shown(self):
        home, fake = self.keep_in_a_new_folder(), self.serve(packets=[packet()])
        typed = "K7M2P-Q4XWZ-3ABCD-EFGH5"
        code, out, err = self.run_command(f"{fake.url}/", "connect", typed, "--client", "some-tool", "--model", "some-model", key="")
        self.assertEqual((code, err), (0, ""))
        self.assertNotIn(KEY, out)
        self.assertIn("Now run next.", out)
        self.assertEqual(fake.bodies("/agent/v1/connect"), [{"code": CODE, "client": "some-tool", "model": "some-model"}])
        with open(os.path.join(home, ".gitignore"), encoding="utf-8") as file:
            self.assertEqual(file.read(), "*\n")
        if os.name == "posix":
            self.assertEqual(os.stat(aeon.KEY_FILE).st_mode & 0o777, 0o600)

        code, out, _err = self.run_command("", "next", key="")
        self.assertEqual(code, 0, "every later command finds the address, the key and the names")
        self.assertIn("小滿", out)
        self.assertEqual(fake.bodies("/agent/v1/next"), [{"client": "some-tool", "model": "some-model"}])

        code, out, _err = self.run_command(fake.url, "connect", typed, key="")
        self.assertEqual((code, len(fake.bodies("/agent/v1/connect"))), (0, 1), "the same text pasted again just goes on")
        self.assertIn("Call next.", out)

    def test_a_refused_code_keeps_the_key_that_works(self):
        self.keep_in_a_new_folder()
        fake = self.serve()
        self.run_command(fake.url, "connect", CODE, key="")
        code, out, _err = self.run_command(fake.url, "connect", "aaaaa-aaaaa-aaaaa-aaaaa", key="")
        self.assertEqual(code, 1)
        self.assertIn("code_unknown", out)
        self.assertEqual(self.run_command("", "status", key="")[0], 0)

    def test_one_folder_keeps_a_connection_for_tasks_and_one_for_daily_life(self):
        self.keep_in_a_new_folder()
        fake = self.serve(packets=[packet()])
        fake.invite("lifecode", "aeon_for-daily-life", name="晚上", scope="life")
        for code in (CODE, "LIFE-CODE"):
            self.assertEqual(self.run_command(fake.url, "connect", code, key="")[0], 0)
        self.run_command("", "next", key="")
        self.run_command("", "life_next", '{"request_id":"visit"}', key="")
        self.run_command("", "life_yield", '{"run_id":"run_晚上"}', key="")
        self.run_command("", "act", '{"kind":"pass"}', key="")
        self.assertEqual([fake.keys_used(f"/agent/v1/{name}") for name in ("next", "act", "life_next", "life_yield")], [[KEY], [KEY], ["aeon_for-daily-life"], ["aeon_for-daily-life"]])
        code, out, _err = self.run_command("", "status", key="")
        shown = json.loads(out)
        self.assertEqual((code, shown["key"], shown["also_connected"]), (0, {"label": "晚上"}, [{"label": "測試", "for": "tasks"}]))
        self.assertIn("life_next for daily life", out)
        self.assertEqual(list(shown)[-1], "next_steps", "the advice stands at the end")

    def test_work_goes_back_with_the_key_that_took_it(self):
        self.keep_in_a_new_folder()
        fake = self.serve(packets=[packet("tsk_1")], answers=[refusal(422, "invalid_action")])
        fake.invite("othercode", "aeon_other-key", name="另一條", packets=[packet("tsk_2"), packet("tsk_3")])
        self.run_command(fake.url, "connect", CODE, key="")
        self.run_command("", "next", key="")
        self.run_command(fake.url, "connect", "other-code", key="")
        self.assertIn("tsk_2", self.run_command("", "next", key="")[1])
        self.run_command("", "act", '{"kind":"pass"}', "--task", "tsk_1", key="")
        self.run_command("", "act", '{"kind":"pass"}', key="")
        self.assertEqual(fake.keys_used("/agent/v1/act"), [KEY, "aeon_other-key"])
        self.assertEqual([body["task_id"] for body in fake.bodies("/agent/v1/act")], ["tsk_1", "tsk_2"])

    def test_next_asks_every_connection_until_one_has_work(self):
        self.keep_in_a_new_folder()
        fake = self.serve(packets=[packet()])
        fake.invite("othercode", "aeon_other-key", name="另一條")
        for code in (CODE, "other-code"):
            self.run_command(fake.url, "connect", code, key="")
        for _ in range(2):
            self.assertIn("小滿", self.run_command("", "next", key="")[1])
        self.assertEqual(fake.keys_used("/agent/v1/next"), ["aeon_other-key", KEY, KEY], "the one that had work is asked first the next time")

    def test_a_new_code_for_the_same_connection_takes_the_place_of_the_old_key(self):
        self.keep_in_a_new_folder()
        fake = self.serve()
        self.run_command(fake.url, "connect", CODE, key="")
        fake.invite("newcode", "aeon_new-key", packets=[packet()])
        self.assertEqual(self.run_command("", "status", key="")[0], 1, "the old key is cut off")
        self.assertEqual(self.run_command(fake.url, "connect", "new-code", key="")[0], 0)
        self.assertNotIn("also_connected", self.run_command("", "status", key="")[1])
        self.assertIn("小滿", self.run_command("", "next", key="")[1])

    def test_a_folder_without_a_connection_says_where_to_get_one(self):
        self.keep_in_a_new_folder()
        for arguments in (["status"], ["--url", "https://aeon.example.org", "next"]):
            err = io.StringIO()
            with mock.patch.dict(os.environ, {"AEON_URL": "", "AEON_KEY": ""}), contextlib.redirect_stderr(err), self.assertRaises(SystemExit):
                aeon.read_options(arguments)
            self.assertIn("重新拿代碼", err.getvalue())

    def test_a_connection_that_was_taken_back_does_not_hide_one_that_works(self):
        self.keep_in_a_new_folder()
        fake = self.serve(packets=[packet()])
        fake.invite("othercode", "aeon_other-key", name="另一條")
        for code in (CODE, "othercode"):
            self.run_command(fake.url, "connect", code, key="")
        del fake.connections["aeon_other-key"]
        code, out, _err = self.run_command("", "status", key="")
        self.assertEqual((code, json.loads(out)["key"]), (0, {"label": "測試"}))
        self.assertIn("小滿", self.run_command("", "next", key="")[1])

    def test_a_key_in_the_environment_comes_first_and_connect_says_so(self):
        self.keep_in_a_new_folder()
        fake = self.serve()
        _code, out, _err = self.run_command(fake.url, "connect", CODE)
        self.assertIn("unset AEON_KEY", out)
        self.assertNotIn(KEY, out)

    def test_a_code_is_not_spent_where_the_key_cannot_be_kept(self):
        home, fake = self.keep_in_a_new_folder(), self.serve()
        with open(home, "w", encoding="utf-8") as file:
            file.write("a file is in the way")
        code, _out, err = self.run_command(fake.url, "connect", CODE, key="")
        self.assertEqual((code, fake.requests), (1, []))
        self.assertTrue(err)

    def test_a_saved_key_goes_only_to_the_address_it_came_from(self):
        self.keep_in_a_new_folder()
        fake, other = self.serve(), self.serve()
        self.run_command(fake.url, "connect", CODE, key="")
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            self.run_command(other.url, "status", key="")
        self.assertEqual(other.requests, [])

    def test_next_prints_the_packet_and_the_next_step(self):
        fake = self.serve(packets=[packet()])
        code, out, _err = self.run_command(fake.url, "next", "--client", "some-tool", "--model", "some-model")
        self.assertEqual(code, 0)
        self.assertIn("小滿", out)
        self.assertEqual(json.loads(out), packet(), "one JSON text and nothing around it")
        self.assertEqual(out.count("next_steps"), 1)
        self.assertEqual(fake.bodies("/agent/v1/next"), [{"client": "some-tool", "model": "some-model"}])

    def test_act_uses_the_held_task(self):
        fake = self.serve(packets=[packet()])
        code, _out, _err = self.run_command(fake.url, "act", '{"kind":"pass"}', "--step", "2")
        self.assertEqual(code, 0)
        self.assertEqual(fake.bodies("/agent/v1/act"), [{"action": {"kind": "pass"}, "step": 2, "task_id": "tsk_1", "client": "aeon.py"}])

    def test_an_answer_that_comes_too_late_is_told_what_became_of_the_task(self):
        self.keep_in_a_new_folder()
        fake = self.serve(packets=[packet()], answers=[refusal(409, "task_closed", "This task was closed.")])
        self.run_command(fake.url, "connect", CODE, key="")
        self.run_command("", "next", key="")
        fake.connections[KEY]["packets"].clear()
        code, out, _err = self.run_command("", "act", '{"kind":"pass"}', key="")
        self.assertEqual((code, json.loads(out)["error"]["message"]), (1, "This task was closed."))
        self.assertEqual([body["task_id"] for body in fake.bodies("/agent/v1/act")], ["tsk_1"])

    def test_one_command_hands_a_task_back_and_takes_the_following_one(self):
        self.keep_in_a_new_folder()
        fake = self.serve(packets=[packet("tsk_1"), packet("tsk_2")])
        fake.invite("othercode", "aeon_other-key", name="另一條", packets=[packet("tsk_3", kind="assignment")])
        for code in ("other-code", CODE):
            self.run_command(fake.url, "connect", code, key="")
        self.run_command("", "next", key="")
        ahead = lambda *command: json.loads(self.run_command("", *command, "--next", key="")[1])
        self.assertEqual(ahead("act", '{"kind":"pass"}')["next"]["task"]["id"], "tsk_2")
        last = ahead("act", '{"kind":"pass"}')
        self.assertEqual((last["accepted"], last["next"]["task"]), (True, None), "another connection in this folder stands for somebody else")
        self.run_command("", "next", key="")
        self.run_command("", "report", '{"summary":"好"}', key="")
        self.assertEqual([body["task_id"] for body in [*fake.bodies("/agent/v1/act"), *fake.bodies("/agent/v1/report")]], ["tsk_1", "tsk_2", "tsk_3"])
        self.assertEqual(fake.keys_used("/agent/v1/report"), ["aeon_other-key"])

    def test_a_resident_asks_only_for_what_is_theirs(self):
        fake = self.serve(packets=[packet()])
        self.run_command(fake.url, "next", "--resident", "res_1")
        self.assertEqual(fake.bodies("/agent/v1/next"), [{"resident_id": "res_1", "client": "aeon.py"}])

    def test_a_long_answer_is_one_json_text_with_lines_of_a_readable_length(self):
        long = packet(view={"seat": "s01", "news": [{"text": "漲潮" * 30, "round": number} for number in range(4)]})
        text = aeon.layout(long)
        self.assertEqual(json.loads(text), long)
        self.assertLess(max(map(len, text.splitlines())), 200)
        self.assertLess(len(text), 0.8 * len(json.dumps(long, ensure_ascii=False, indent=2)))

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

    def test_a_report_saved_by_a_windows_tool_arrives_whole_or_not_at_all(self):
        fake = self.serve(packets=[packet(kind="assignment")] * 3)
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "report.md")
            for encoding in ("utf-16", "utf-8-sig", "big5"):
                with open(path, "w", encoding=encoding, newline="\r\n") as file:
                    file.write("結論\n\n細節。")
                code, _out, err = self.run_command(fake.url, "report", f"@{path}")
        self.assertEqual([body["report"] for body in fake.bodies("/agent/v1/report")], [{"summary": "結論", "content": "結論\n\n細節。"}] * 2)
        self.assertEqual(code, 1)
        self.assertIn("not UTF-8, so nothing was sent", err)

    def test_the_name_of_a_file_is_never_handed_back_as_the_report(self):
        fake = self.serve(packets=[packet(kind="assignment")])
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "report.json")
            with open(path, "w", encoding="utf-8") as file:
                file.write('{"summary":"好"}')
            code, _out, err = self.run_command(fake.url, "report", path)
        self.assertEqual((code, fake.bodies("/agent/v1/report")), (1, []))
        self.assertIn(f'write "@{path}"', err)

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
        self.assertEqual(json.loads(out)["error"]["code"], "aeon_paused")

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

    def test_what_is_meant_for_this_computer_goes_through_no_proxy(self):
        fake, proxy = self.serve(), Server(lambda *_request: (200, {}))
        self.addCleanup(proxy.close)
        environment = {**os.environ, "HTTP_PROXY": proxy.url, "NO_PROXY": "", "AEON_URL": fake.url, "AEON_KEY": KEY}
        subprocess.run([sys.executable, "-B", aeon.__file__, "status"], env=environment, capture_output=True, check=True)
        self.assertEqual((proxy.requests, fake.keys_used("/agent/v1/status")), ([], [KEY]))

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
