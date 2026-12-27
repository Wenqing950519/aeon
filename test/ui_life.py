"""A resident whose AIs are programs of their own: what one leaves, the next goes on from, and the page tells it.

The steps are taken by the real kit in separate processes. How the pages look in every size is for ui_pages.py.
"""
import json
import os
import subprocess
import sys

from playwright.sync_api import sync_playwright

from life_server import ROOT, api, server
from ui_browser import launch

OUT = ROOT / "test-results" / "revamp"
OVERFLOW = []


def actor(url, person, name):
    key = api(url, "keys", {"label": name, "scope": {"type": "life", "resident_id": person}})["secret"]
    env = dict(os.environ, AEON_URL=url, AEON_KEY=key, AEON_CLIENT=name, AEON_MODEL=f"{name}-model", PYTHONUTF8="1")

    def call(op, **fields):
        proc = subprocess.run([sys.executable, "-B", "kit/aeon.py", f"life_{op}", "-"], cwd=ROOT, env=env,
                              capture_output=True, input=json.dumps(fields).encode(), timeout=10)
        if proc.returncode:
            raise RuntimeError(f"{op} failed in {name}, exit {proc.returncode}")
        answer, _ = json.JSONDecoder().raw_decode(proc.stdout.decode("utf-8"))
        return answer
    return call


def address(packet):
    return dict(resident_id=packet["resident_id"], run_id=packet["run_id"],
                generation=packet["generation"], base_revision=packet["revision"])


def handoff(url, person):
    """Separate Python processes, separate keys. Never pass secrets on the command line."""
    west, east = actor(url, person, "West"), actor(url, person, "East")
    packet = west("next", request_id="morning", max_steps=4)
    call = west
    for pos, (source, reason, question) in enumerate([
            ("roster", "我想弄清楚哪一天能找到志工。", "平日沒有人值班，可以把收音機留在哪裡？"),
            ("library", "先看看公告有沒有寫雨天的安排。", "從圖書館出發，還趕得上末班車嗎？"),
            ("market", "攤位跟教室收費不一樣，想知道差別在哪。", "借工具自己修，還是去上木器保養課？")]):
        if pos == 1:
            call = east
            packet = call("next", request_id="evening", max_steps=3)
            assert packet["revision"] == 2 and packet["remaining"] == 7
            assert "收音機" in json.dumps(packet, ensure_ascii=False)
        action = dict(action_id=f"picked-{pos}", kind="read", source=source, reason=reason, intent="沿著線索繼續查。")
        chosen = call("prepare", **address(packet), **action)
        result = {"open_question": question}
        if pos == 0:
            result["lesson"] = {"text": "平日寄放方式另見服務欄。"}
        saved = call("commit", **address(chosen), action_id=action["action_id"], result=result)
        if pos != 1:
            call("yield", **address(saved))
        else:
            packet = call("next", request_id="evening", max_steps=3)
    life = api(url, f"residents/{person}/life")["life"]
    assert life["revision"] == 6 and life["completed"] == 3


def shot(page, name):
    page.screenshot(path=OUT / f"{name}.png", animations="disabled")
    checks = page.evaluate("""() => Array.from(document.querySelectorAll('html, .sheet, dialog[open] .overlay-body'))
        .filter(n => n.scrollWidth > n.clientWidth + 1).map(n => [n.className || 'root', n.scrollWidth, n.clientWidth])""")
    if checks:
        OVERFLOW.append((name, checks))


def visit(page, url, path, selector, theme="light"):
    page.goto(f"{url}/?theme={theme}#/{path}")
    page.locator(selector).first.wait_for()


def viewport(page, width, height):
    page.set_viewport_size({"width": width, "height": height})


def begin(page, url):
    """Somebody adds a resident and gives them steps, all on the page."""
    visit(page, url, "overview", ".life-cover")
    page.get_by_role("button", name="加一位居民", exact=True).first.click()
    page.locator("dialog input[name=name]").fill("晴川")
    page.locator("dialog button[type=submit]").click()
    page.get_by_role("button", name="活動設定", exact=True).click()
    form = page.get_by_role("dialog", name="晴川的活動設定")
    form.get_by_role("switch", name="可以活動").check()
    form.locator("input[name=grant]").fill("8")
    form.locator("button[type=submit]").click()
    form.wait_for(state="detached")
    person = api(url, "life")["residents"][0]
    assert person["enabled"] and person["remaining"] == 8
    return person["resident_id"]


def who_was_here(page, url, person):
    # The page has been open all along. A moment ago it may have been read in the middle of the third step.
    visit(page, url, f"residents/{person}", ".life-step")
    page.reload()
    page.locator(".life-chain-aside").wait_for()
    # What counts as a choice depends on the news of the day, so the page is held against what AEON counted.
    [counted] = api(url, f"residents/{person}/life")["life"]["preferences"]
    habit = page.locator(".preference").inner_text().split()
    assert [habit[habit.index(name) + 1] for name in ("查紀錄", "看現場")] == [str(counted[part]) for part in ("support", "counter")], habit
    chain = page.locator(".life-chain-aside a")
    assert chain.count() == 2
    assert "East-model" in chain.nth(0).inner_text() and "第 2–3 步" in chain.nth(0).inner_text()
    assert "West-model" in chain.nth(1).inner_text()
    shot(page, "resident")
    chain.nth(1).click()
    back = page.get_by_role("link", name="回到最近的經歷")
    back.wait_for()
    assert "志工排班表" in page.locator(".life-step").inner_text()
    back.click()
    page.locator(".preference").wait_for()
    page.get_by_role("button", name="為什麼這樣選").first.click()
    page.locator(".step-evidence").wait_for()
    shot(page, "evidence")
    page.keyboard.press("Escape")
    # From a lesson back to the one step it came from.
    visit(page, url, "lessons", ".lesson")
    page.locator(".lesson a[href*='step=1']").first.click()
    page.locator(".life-step").first.wait_for()
    assert page.locator(".life-step").count() == 1


def interruption(page, url):
    """The line is lost and comes back. What was on the page stays, and nothing in AEON changes."""
    refresh = "document.dispatchEvent(new Event('visibilitychange'))"
    visit(page, url, "overview", ".life-entry")
    before = api(url, "life")
    page.context.set_offline(True)
    page.evaluate(refresh)
    page.locator(".system-state, .topbar").get_by_text("連不上", exact=False).first.wait_for()
    assert page.locator(".life-entry").first.is_visible()
    shot(page, "interrupted")
    page.context.set_offline(False)
    page.evaluate(refresh)
    page.get_by_text("紀元已連線", exact=False).first.wait_for()
    assert api(url, "life") == before


def compare(page, url, person):
    """Three copies buy the same things, and the result is kept as a file."""
    before = api(url, f"residents/{person}/life")["life"]
    visit(page, url, f"residents/{person}?tab=lab", ".life-record")
    page.get_by_role("button", name="開始比較", exact=True).click()
    form = page.get_by_role("dialog", name="讓三份副本各買一次東西")
    form.locator("details summary").first.click()
    form.locator("[name=seed]").fill("52")
    form.locator("button[type=submit]").click()
    page.locator(".comparison").wait_for()
    matched = [item for item in api(url, f"residents/{person}/snapshots")["branches"] if item.get("comparison_id")]
    assert len(matched) == 3 and all(item["world"]["status"] == "running" and item["world"]["seed"] == 52 for item in matched)
    api(url, f"worlds/{matched[0]['world']['id']}/demo-round", {})
    page.reload()
    page.locator(".comparison").get_by_text("示範代打", exact=False).first.wait_for()
    with page.expect_download() as saved:
        page.get_by_role("button", name="匯出結果", exact=True).click()
    result = json.loads(saved.value.path().read_text(encoding="utf-8"))
    assert len(result["rows"]) == 3 and result["completed"] == 1
    assert "non_ai" in result["limitations"] and "incomplete" in result["limitations"]
    assert "晴川" not in json.dumps(result, ensure_ascii=False) and "memory" not in json.dumps(result)
    assert api(url, f"residents/{person}/life")["life"] == before
    viewport(page, 360, 800)
    page.locator(".comparison").scroll_into_view_if_needed()
    shot(page, "comparison-360")
    viewport(page, 1366, 768)


def no_result(page, url, person):
    """An AI goes away in the middle of a step, comes back, and cannot say what became of it."""
    before = api(url, f"residents/{person}/life")["life"]
    call = actor(url, person, "Interrupted")
    chosen = call("prepare", **address(call("next", request_id="last", max_steps=1)), action_id="lost", kind="reflect",
                  reason="想再看一次。", intent="這兩個時間能配合嗎？")
    call("yield", **address(chosen))
    packet = call("next", request_id="recovery", max_steps=1)
    call("yield", **address(call("commit", **address(packet), action_id="lost", result={"outcome": "unknown"})))
    visit(page, url, f"residents/{person}", ".life-step")
    assert "沒有得到結果" in page.locator(".life-step").first.inner_text()
    shot(page, "no-result")
    life = api(url, f"residents/{person}/life")["life"]
    assert life["last"]["outcome"] == "unknown" and life["completed"] == before["completed"]
    assert life["remaining"] == before["remaining"] - 1 and not life["pending_id"]


def run():
    OUT.mkdir(parents=True, exist_ok=True)
    with server() as url, sync_playwright() as pw:
        browser = launch(pw)
        page = browser.new_page(viewport={"width": 1366, "height": 768}, locale="zh-TW", timezone_id="Asia/Taipei")
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.set_default_timeout(7000)
        person = begin(page, url)
        handoff(url, person)
        for part in (who_was_here, compare, no_result):
            part(page, url, person)
        interruption(page, url)
        assert not errors and not OVERFLOW, (errors, OVERFLOW)
        browser.close()


if __name__ == "__main__":
    run()
    print("Two programs in turn, their traces on the page, a comparison, a step without a result and a lost line passed")
