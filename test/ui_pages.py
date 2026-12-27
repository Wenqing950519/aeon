"""Walks through every page of a throwaway AEON and lists what a person could trip over.

python -B test/ui_pages.py              every page
python -B test/ui_pages.py 世界 連線      only the pages whose name contains one of these words

Each page is looked at in seven sizes, in both themes and with the text spread out, walked through with the Tab key alone,
and every button on it is pressed once: something has to happen, and a window that opens has to take the keyboard, close
with Esc and give it back.
"""
from collections import defaultdict
import json
import sys
import time

from playwright.sync_api import Error, sync_playwright

from life_server import PUBLIC, ROOT, api, server
from ui_browser import launch

OUT = ROOT / "test-results" / "pages"
CHECK = (ROOT / "test/page-check.browser.mjs").read_text(encoding="utf-8").replace("export const", "const").replace("export function", "function")
SIZES = [(1440, 900), (1920, 1080), (1024, 768), (768, 1024), (390, 844), (360, 740), (320, 640)]
FIRST = SIZES[0]
LONG = "Donaudampfschifffahrtselektrizitaetenhauptbetriebswerkbauunterbeamtengesellschaft" * 2  # no place to break
SAMPLES = "工具"  # Every component side by side, for whoever works on them. Its buttons do nothing.


def fill(url):
    """What a week of use leaves behind: worlds in every state, work waiting, running and done, connections, alerts."""
    seeded = api(url, "aeon/seed-demo", {})
    people, worlds = seeded["residents"], seeded["worlds"]
    api(url, "keys", {"label": "小林的電腦", "scope": {"type": "all"}})
    api(url, "keys", {"label": "只看港口", "scope": {"type": "world", "world_id": worlds["harbor"]}})
    gone = api(url, "keys", {"label": "收回的", "scope": {"type": "assignment"}})
    api(url, f"keys/{gone['key']['id']}/revoke", {})
    task = api(url, "tasks", {"title": "整理會議重點", "brief": "把下面的會議內容整理成五點。"})["task"]["id"]
    done = api(url, "tasks", {"title": "想三個活動名稱", "brief": "給社區中心的週末活動。", "resident_id": people[0]})["task"]["id"]
    api(url, f"tasks/{done}/paste", {"text": "一、週末來坐坐\n二、鄰居的下午\n三、一起修東西"})
    closed = api(url, "worlds", {"name": "結束的市集", "template": "harbor", "residents": people[:2], "max_rounds": 1})["world"]["id"]
    api(url, f"worlds/{closed}/start", {})
    api(url, f"worlds/{closed}/demo-round", {})
    # The longest names anybody may give.
    long = api(url, "residents", {"name": LONG[:40], "persona": LONG})["resident"]["id"]
    api(url, "keys", {"label": LONG[:60], "scope": {"type": "resident", "resident_id": long}})
    long_task = api(url, "tasks", {"title": LONG[:120], "brief": LONG, "resident_id": long})["task"]["id"]
    long_world = api(url, "worlds", {"name": LONG[:60], "template": "harbor", "residents": [long, *people[:2]], "max_rounds": 2})["world"]["id"]
    api(url, f"worlds/{long_world}/start", {})
    api(url, f"worlds/{long_world}/demo-round", {})
    ids = {"person": people[0], "other": people[4], "closed": closed, "task": task, "done": done, "long": long, "long_task": long_task, "long_world": long_world, **worlds}
    return {
        "首頁": "overview", "居民": "residents", "一位居民": "residents/{person}", "另一位居民": "residents/{other}", "連線": "connect", "實驗室": "lab",
        "世界": "worlds", "港口世界": "worlds/{harbor}", "採購世界": "worlds/{procurement}", "主持的世界": "worlds/{freeform}",
        "結束的世界": "worlds/{closed}", "世界的結果": "worlds/{closed}/report", "還沒有結果": "worlds/{procurement}/report",
        "任務": "tasks", "等著做的任務": "tasks/{task}", "做完的任務": "tasks/{done}", "心得": "lessons", "警示": "alerts", "活動紀錄": "activity",
        "名字很長的居民": "residents/{long}", "名字很長的世界": "worlds/{long_world}", "標題很長的任務": "tasks/{long_task}",
        "設定": "settings", "說明": "guide", "名詞表": "glossary", "工具": "kit", "不存在的居民": "residents/res_nobodyhere", "不存在的頁": "nowhere",
    }, ids


class Walk:
    def __init__(self, page):
        self.page, self.url, self.name = page, "", ""
        self.found = defaultdict(lambda: defaultdict(list))
        self.visits = 0
        page.on("pageerror", lambda error: self.note(f"程式出錯：{error}", "開著的時候"))
        page.on("console", self.hear)
        for event in ("download", "filechooser"):
            page.on(event, self.receive)
        self.answers = 0

    def note(self, problem, moment):
        self.found[self.name][problem].append(moment)

    def hear(self, message):
        # The server says no to what does not exist and to a wrong password; that is what those are for.
        if message.type == "error" and not self.name.startswith("不存在") and "403" not in message.text:
            self.note(f"瀏覽器紀錄了錯誤：{message.text[:160]}", "開著的時候")

    # What the browser itself opens for a button: a file it keeps, or the window to choose one.
    def receive(self, _):
        self.answers += 1

    def visit(self, path, theme="light"):
        self.visits += 1
        self.page.goto(f"{self.url}/?visit={self.visits}&theme={theme}#/{path}")
        self.settle()

    def settle(self):
        self.page.wait_for_function("() => document.querySelector('main h1') && !document.querySelector('main .loading:not(.kit *)')", timeout=8000)
        self.page.wait_for_timeout(120)

    def look(self, moment):
        for problem in self.page.evaluate("whatIsWrong()"):
            self.note(problem, moment)

    def sizes(self, path):
        for theme in ("light", "dark"):
            self.visit(path, theme)
            for width, height in SIZES if theme == "light" else [FIRST, (390, 844)]:
                self.page.set_viewport_size({"width": width, "height": height})
                self.page.wait_for_timeout(80)
                self.look(f"{width}{'' if theme == 'light' else ' 深色'}")
                if width in (1440, 390) and theme == "light":
                    self.page.screenshot(path=OUT / f"{self.name}-{width}.png", animations="disabled")
            if theme == "light":
                self.spread()
            self.page.set_viewport_size({"width": FIRST[0], "height": FIRST[1]})

    def sign_in(self):
        """The two screens in front of a public AEON. A wrong entry has to be said at the field it is about."""
        good, code = "一組夠長的測試密碼 2026", PUBLIC["AEON_SETUP_CODE"]
        self.name = "第一次設定"
        self.sizes("overview")
        self.keyboard("overview")
        self.visit("overview")
        self.page.get_by_label("設定碼").fill(code)
        self.page.get_by_label("新的密碼", exact=True).fill(good)
        again = self.page.get_by_label("再輸入一次新的密碼", exact=True)
        again.fill(good + "！")
        self.page.get_by_role("button", name="設定密碼並登入").click()
        if not self.page.locator(".sign-in .field-error", has_text="不一樣").count() or again.get_attribute("aria-invalid") != "true":
            self.note("兩次密碼不同時，沒有在那一欄說明", "設定密碼")
        again.fill(good)
        self.page.get_by_role("button", name="設定密碼並登入").click()
        self.page.wait_for_selector("nav")
        self.page.context.clear_cookies()
        self.name = "登入"
        self.sizes("overview")
        self.keyboard("overview")
        self.visit("overview")
        self.page.get_by_label("密碼", exact=True).fill("不對的密碼不對的密碼")
        self.page.get_by_role("button", name="登入").click()
        self.page.wait_for_function("() => document.querySelector('.sign-in .field-error').textContent.includes('密碼')")
        self.look("密碼不對")
        self.page.get_by_label("密碼", exact=True).fill(good)
        self.page.get_by_role("button", name="登入").click()
        self.page.wait_for_selector("nav")

    def spread(self):
        self.page.evaluate("spread()")
        for width, height in [(390, 844), FIRST]:
            self.page.set_viewport_size({"width": width, "height": height})
            self.page.wait_for_timeout(80)
            for problem in self.page.evaluate("whatIsLost()"):
                self.note(problem, f"{width}，字距和行距加大")

    def keyboard(self, path):
        self.visit(path)
        wanted = {control["place"]: control["name"] for control in self.page.evaluate("whatTabReaches()") if not control["skip"]}
        start = self.page.evaluate("whereIsFocus()")
        reached = {start["place"]} if start else set()
        for _ in range(self.page.evaluate("countStops()") + 12):
            self.page.keyboard.press("Tab")
            here = self.page.evaluate("whereIsFocus()")
            if here is None:
                if reached:
                    break
                continue
            if here["place"] in reached:
                break
            reached.add(here["place"])
            if not here["shown"]:
                self.note(f"看不出鍵盤在哪裡：{here['name']}", "用鍵盤走")
            if here["covered"]:
                self.note(f"鍵盤走到了，但被別的東西蓋住：{here['name']}", "用鍵盤走")
        for place in sorted(set(wanted) - reached)[:8]:
            self.note(f"鍵盤走不到：{wanted[place]}", "用鍵盤走")

    def press(self, path):
        self.visit(path)
        for index, name in enumerate(self.page.evaluate("pressNames()")):
            self.visit(path)
            if index >= len(self.page.evaluate("pressNames()")):
                break
            button = self.page.evaluate_handle("(index) => whatCanBePressed()[index]", index).as_element()
            self.page.evaluate("startWatching()")
            answers = self.answers
            try:
                button.click(timeout=2500)
                self.page.wait_for_function("() => whatChanged()", timeout=1800)
            except Error:
                if self.answers == answers:
                    self.note(f"按了沒有反應：{name}", "按下去")
                    continue
            self.page.wait_for_timeout(350)
            # A button is busy, and without the keyboard, until the answer has come.
            self.page.wait_for_function("() => !document.querySelector('[aria-busy=true]')", timeout=8000)
            self.look(f"按「{name}」之後")
            if self.page.locator("dialog[open]").count():
                self.window(name)
            elif self.page.evaluate("whereIsFocus()") is None:
                self.note(f"按了之後，鍵盤不見了：{name}", "按下去")

    def window(self, name):
        if not self.page.evaluate("isInDialog()"):
            self.note(f"視窗打開了，鍵盤還留在後面：{name}", "視窗")
        self.page.set_viewport_size({"width": 360, "height": 740})
        self.page.wait_for_timeout(80)
        self.look(f"{name} 的視窗，360")
        self.page.set_viewport_size({"width": FIRST[0], "height": FIRST[1]})
        self.page.keyboard.press("Escape")
        self.page.wait_for_timeout(300)
        if self.page.locator("dialog[open]").count():
            self.note(f"按 Esc 關不掉：{name}", "視窗")
        elif self.page.evaluate("whereIsFocus()") is None:
            self.note(f"關掉視窗之後，鍵盤不見了：{name}", "視窗")


def tell(found):
    total = 0
    for name, problems in found.items():
        print(f"\n{name}")
        for problem, moments in problems.items():
            total += 1
            print(f"  {problem}（{'、'.join(dict.fromkeys(moments))}）"[:300])
    return total


def run(words):
    OUT.mkdir(parents=True, exist_ok=True)
    with server() as fresh, server() as used, server(PUBLIC) as public, sync_playwright() as pw:
        browser = launch(pw)
        context = browser.new_context(viewport={"width": FIRST[0], "height": FIRST[1]}, locale="zh-TW", timezone_id="Asia/Taipei", permissions=["clipboard-read", "clipboard-write"])
        context.add_init_script(CHECK)
        page = context.new_page()
        page.set_default_timeout(9000)
        walk = Walk(page)
        steps = (walk.sizes, walk.keyboard, walk.press)

        def go(walk_url, pages, ids=None):
            walk.url = walk_url
            for walk.name, path in pages.items():
                if words and not any(word in walk.name for word in words):
                    continue
                started = time.monotonic()
                for step in steps[:1] if walk.name == SAMPLES else steps:
                    try:
                        step(path.format(**(ids or {})))
                    except Error as error:
                        walk.note(f"走不下去：{str(error).splitlines()[0]}", step.__name__)
                print(f"{walk.name}：{len(walk.found[walk.name])} 個問題，{time.monotonic() - started:.0f} 秒", flush=True)

        go(fresh, {f"第一天的{name}": path for name, path in {"首頁": "overview", "居民": "residents", "世界": "worlds", "任務": "tasks", "連線": "connect", "實驗室": "lab"}.items()})
        go(used, *fill(used))
        if not words or any(word in "第一次設定 登入" for word in words):
            walk.url = public
            walk.sign_in()
            print(f"第一次設定與登入：{len(walk.found['第一次設定']) + len(walk.found['登入'])} 個問題", flush=True)
        browser.close()
    (OUT / "problems.json").write_text(json.dumps(walk.found, ensure_ascii=False, indent=1), encoding="utf-8")
    total = tell(walk.found)
    print(f"\n一共 {total} 個問題，圖片和清單在 {OUT.relative_to(ROOT)}")
    return total


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(1 if run(sys.argv[1:]) else 0)
