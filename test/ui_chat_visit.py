"""One choice of a resident, carried to a chat AI on a phone. The page is left halfway and opened again later.

The answers are written here. test/life-pages.test.mjs and `review.mjs keyboard A2` go through the same window; only a real
browser can leave a page in the middle, on a screen as narrow as this.
"""
import json
import time

from playwright.sync_api import sync_playwright

from ui_browser import launch
from ui_life import OUT, OVERFLOW, api, server, shot


def until(holds, what):
    for _ in range(60):
        if holds():
            return
        time.sleep(.05)
    raise AssertionError(what)


def run():
    OUT.mkdir(exist_ok=True, parents=True)
    with server() as url, sync_playwright() as engine:
        browser = launch(engine)
        page = browser.new_page(viewport={"width": 390, "height": 844})
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.set_default_timeout(5500)
        people = [api(url, "residents", {"name": name})["resident"]["id"] for name in ("Rowan", "Other")]
        api(url, "life", {"residents": people, "enabled": True, "grant": 3})
        row = lambda: api(url, f"residents/{people[0]}/life")["life"]
        page.goto(url + "/#/residents/" + people[0])
        dialog = page.get_by_role("dialog", name="讓 AI 幫他選", exact=True)
        answer = dialog.locator("textarea")

        def click(name):
            dialog.get_by_role("button", name=name, exact=True).click()

        page.get_by_role("button", name="讓 AI 幫他選", exact=True).click()
        click("開始")
        answer.wait_for()
        carried = dialog.locator("pre").inner_text()
        assert "Rowan" in carried and "Other" not in carried
        assert all(word not in carried for word in ["aeon_", "run_id", "resident_id", "generation", "version_id", "action_id", "revision"])
        shot(page, "chat-choose")

        answer.fill("我想一下再說。")
        click("下一步")
        dialog.locator("[role=alert] .field-error").wait_for()
        assert answer.input_value() == "我想一下再說。" and not row()["pending_id"]
        answer.fill("好的：\n```json\n" + json.dumps({"kind": "read", "source": "roster", "intent": "Check the hours.", "reason": "I have a radio."}) + "\n```")
        click("下一步")
        dialog.get_by_role("button", name="存起來", exact=True).wait_for()
        assert "志工只在週末值班" in dialog.inner_text() and row()["pending_id"]
        shot(page, "chat-look-back")

        # Nobody pressed anything: the phone went to another page. The place is free for others at once.
        held = row()["status"]
        page.goto("about:blank")
        until(lambda: row()["status"] != "busy", "whoever leaves the page still holds the resident")
        assert held == "busy" and row()["pending_id"]
        page.goto(f"{url}/#/residents/{people[0]}?choose=1")
        dialog.get_by_role("button", name="存起來", exact=True).wait_for()
        assert "上次選到這裡" in dialog.inner_text()
        answer.fill(json.dumps({"open_question": "Which day is the station open?"}))
        click("存起來")
        dialog.get_by_text("存好了", exact=True).wait_for()
        shot(page, "chat-saved")
        click("完成")
        dialog.wait_for(state="detached")
        life = row()
        assert life["completed"] == 1 and life["remaining"] == 3 and not life["pending_id"]
        assert life["open_question"] == "Which day is the station open?"
        assert not api(url, "keys")["keys"]
        assert api(url, f"residents/{people[1]}/life")["life"]["completed"] == 0
        assert not errors and not OVERFLOW, (errors, OVERFLOW)
        browser.close()


if __name__ == "__main__":
    run()
    print("One choice on a phone: a refused answer, a page left halfway, and the rest later passed")
