"""The frame around every page, in a real browser: the keys that scroll, the way back, a window over a window, a line
that breaks, a session that ends while somebody is writing, and stillness for whoever asked for it.

python -B test/ui_frame.py
"""
import secrets
import sys

from playwright.sync_api import Error, expect, sync_playwright

from life_server import PUBLIC, api, server
from ui_browser import launch

SHEET = "document.querySelector('.sheet').scrollTop"
FOCUS = "document.activeElement.textContent.trim() || document.activeElement.localName"


# The pages allow no code from a text, so the browser cannot wait for an expression by itself.
def until(page, expression, seconds=6):
    for _ in range(seconds * 20):
        if page.evaluate(expression):
            return
        page.wait_for_timeout(50)
    raise AssertionError(f"沒有等到：{expression}，最後是 {page.evaluate(SHEET)}")


def tab(browser, url, path, **options):
    context = browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-TW", timezone_id="Asia/Taipei", **options)
    page = context.new_page()
    page.on("pageerror", lambda error: print(f"  程式出錯：{error}"))
    page.goto(f"{url}/#/{path}")
    return page


def keys_and_places(browser, url):
    page = tab(browser, url, "overview")
    expect(page.locator("h1")).to_have_text("首頁")
    page.wait_for_selector(".life-entry")
    for key, isDown in [("PageDown", True), ("Home", False), ("Space", True), ("Home", False), ("End", True)]:
        page.keyboard.press(key)
        until(page, f"{SHEET} {'>' if isDown else '==='} 0")
    page.wait_for_timeout(500)
    left = page.evaluate(SHEET)
    page.locator("nav a", has_text="世界").click()
    expect(page.locator("h1")).to_have_text("世界")
    assert page.evaluate(SHEET) == 0
    page.go_back()
    expect(page.locator("h1")).to_have_text("首頁")
    until(page, f"Math.abs({SHEET} - {left}) < 3")
    page.go_forward()
    expect(page.locator("h1")).to_have_text("世界")


def window_over_window(browser, url):
    page = tab(browser, url, "connect")
    row = page.locator("tr", has_text="小林的電腦")
    row.focus()
    page.keyboard.press("Enter")
    drawer = page.locator("dialog.drawer[open]")
    expect(drawer).to_be_visible()
    drawer.get_by_role("button", name="收回").click()
    expect(page.locator("dialog[open]")).to_have_count(2)
    page.keyboard.press("Escape")
    expect(page.locator("dialog[open]")).to_have_count(1)
    assert "收回" in page.evaluate(FOCUS), page.evaluate(FOCUS)
    page.keyboard.press("Escape")
    expect(page.locator("dialog[open]")).to_have_count(0)
    assert "小林的電腦" in page.evaluate(FOCUS), page.evaluate(FOCUS)


def broken_line(browser, url):
    page = tab(browser, url, "residents")
    state = page.locator(".system-state [role=status]")
    expect(state).to_have_text("紀元已連線")
    page.wait_for_selector("main .resident-row")
    people = page.locator("main .resident-row").all_inner_texts()
    page.context.set_offline(True)
    expect(state).to_contain_text("連不上紀元", timeout=9000)
    now = page.locator("main .resident-row").all_inner_texts()
    assert now == people, f"原本的內容要留著：{people}，現在是 {now}"
    page.context.set_offline(False)
    expect(state).to_have_text("紀元已連線", timeout=9000)


def menu_over_a_change(browser, url):
    people = [person["id"] for person in api(url, "residents")["residents"][:2]]
    world = api(url, "worlds", {"name": "會變的世界", "template": "freeform", "residents": people, "max_rounds": 9, "config": {"setting": "車站"}})["world"]["id"]
    api(url, f"worlds/{world}/start", {})
    page = tab(browser, url, f"worlds/{world}")
    more = page.get_by_role("button", name="更多", exact=True)
    more.click()
    for choice, answer in [("Escape", 0), ("Enter", 1)]:
        old = more.element_handle()
        api(url, f"worlds/{world}/demo-round", {})
        for _ in range(180):
            if not old.evaluate("node => node.isConnected"):
                break
            page.wait_for_timeout(50)
        expect(more).to_have_attribute("aria-expanded", "true")
        assert page.evaluate("document.activeElement.getAttribute('role')") == "menuitem", "鍵盤要留在選單裡"
        page.keyboard.press(choice)
        expect(more).to_have_attribute("aria-expanded", "false")
        expect(page.locator("dialog[open]")).to_have_count(answer)
        page.keyboard.press("Escape") if answer else None
        expect(more).to_be_focused()
        page.keyboard.press("Enter")


def bubble_of_a_chart(browser, url):
    page = tab(browser, url, "worlds")
    bubble = page.locator(".tooltip")
    page.locator("main a .track-slot.is-past, main tr .track-slot.is-past").first.hover()
    expect(bubble).to_be_visible()
    page.mouse.down()
    page.mouse.up()
    until(page, "location.hash.startsWith('#/worlds/')")
    expect(page.locator(".round-strip")).to_be_visible()
    expect(bubble).to_be_hidden()


def session_that_ends(browser, url):
    password = secrets.token_urlsafe(16)
    page = tab(browser, url, "tasks?new=1")
    for name, value in [("設定碼", PUBLIC["AEON_SETUP_CODE"]), ("新的密碼", password), ("再輸入一次新的密碼", password)]:
        page.get_by_role("textbox", name=name, exact=True).fill(value)
    page.get_by_role("button", name="設定密碼並登入").click()
    brief = page.locator("dialog textarea").first
    brief.fill("把下面的會議內容整理成五點。")
    page.locator("dialog [name=title]").fill("寫到一半的任務")
    page.evaluate("fetch('/api/admin/logout', { method: 'POST', headers: { 'content-type': 'application/json', 'x-aeon': '1' }, body: '{}' })")
    cover = page.locator("dialog.cover")
    expect(cover).to_be_visible(timeout=9000)
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(cover).to_be_visible()
    page.screenshot(path="test-results/cover.png")
    page.keyboard.type(password)
    page.keyboard.press("Enter")
    expect(cover).to_have_count(0)
    expect(brief).to_have_value("把下面的會議內容整理成五點。")
    page.get_by_role("button", name="交辦出去").click()
    expect(page.locator("main")).to_contain_text("寫到一半的任務")


def stillness(browser, url):
    for path in ["overview", "lab", "worlds", "residents"]:
        page = tab(browser, url, path, reduced_motion="reduce")
        page.wait_for_timeout(1500)
        moving = page.evaluate("document.getAnimations().filter(({ playState }) => playState === 'running').map(({ effect, animationName }) => `${animationName} ${effect.target.className}`)")
        assert moving == [], (path, moving)
        page.context.close()


def run():
    with server() as url, server(PUBLIC) as public, sync_playwright() as pw:
        api(url, "aeon/seed-demo", {})
        api(url, "keys", {"label": "小林的電腦", "scope": {"type": "all"}})
        browser = launch(pw)
        failed = 0
        for check, where in [(keys_and_places, url), (window_over_window, url), (broken_line, url), (menu_over_a_change, url), (bubble_of_a_chart, url), (session_that_ends, public), (stillness, url)]:
            try:
                check(browser, where)
                print(f"通過：{check.__name__}", flush=True)
            except (AssertionError, Error) as error:
                failed += 1
                print(f"沒過：{check.__name__}\n{str(error)[:900]}", flush=True)
        browser.close()
    return failed


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(1 if run() else 0)
