"""Does jobs without a mouse, on pages that never stand still (criteria H).

node scripts/review.mjs keyboard [A2,A4,A5]

Only the Tab key, Enter, Esc and typing. Every step says whether the keyboard is still where the person left it, and at
the end AEON's own data say whether the job is done.
"""
import json
from pathlib import Path
import sys
import threading
import time
from urllib.error import HTTPError
from urllib.request import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "test"))
sys.stdout.reconfigure(encoding="utf-8")

from playwright.sync_api import sync_playwright  # noqa: E402

from life_server import DIRECT, api, server  # noqa: E402
from ui_browser import launch  # noqa: E402

CHANGE = 4  # seconds
PLACE = """() => {
  const node = document.activeElement;
  const box = node.getBoundingClientRect();
  return {
    tag: node.tagName, field: node.name ?? '', row: (node.closest('tr')?.innerText ?? '').slice(0, 60),
    text: (node === document.body ? '（鍵盤不在任何東西上）' : node.innerText || node.getAttribute('aria-label') || '').trim().slice(0, 60),
    pressed: node.getAttribute('aria-pressed'), dialog: Boolean(node.closest('dialog, [role=dialog]')),
    seen: box.width > 0 && box.top >= 0 && box.bottom <= innerHeight,
  };
}"""


class Lost(Exception):
    """The keyboard cannot go on from here."""


def ask(url, secret, operation, body):
    """What an AI asks for. Being turned down is an answer too."""
    request = Request(f"{url}/agent/v1/{operation}", json.dumps(body).encode(), headers={"Content-Type": "application/json", "Authorization": f"Bearer {secret}"})
    try:
        DIRECT.open(request, timeout=10).close()
    except HTTPError as refusal:
        refusal.close()


class Person:
    def __init__(self, page, url):
        self.page, self.url, self.failed = page, url, 0

    def at(self):
        return self.page.evaluate(PLACE)

    def wait(self, seconds):
        self.page.wait_for_timeout(seconds * 1000)

    def press(self, key):
        self.page.keyboard.press(key)
        self.wait(0.15)

    def tab_to(self, wanted, key="Tab", most=200):
        """The number of presses it took, or None."""
        for count in range(most):
            if wanted(self.at()):
                return count
            self.press(key)
        return None

    def say(self, what, good, detail=""):
        self.failed += not good
        print(f"  {'○' if good else '✕'} {what}{'' if good else f'：{detail}'}", flush=True)
        return good

    def must(self, what, good):
        if not self.say(what, good, self.at()):
            raise Lost(what)

    def reach(self, words, most=80):
        """Tab until a link or a button says exactly this, then press it."""
        self.must(f"用 Tab 走得到「{words}」", self.tab_to(lambda place: place["text"] == words, most=most) is not None)
        self.press("Enter")
        self.wait(0.8)

    def fill(self, field, value):
        self.must(f"用 Tab 走得到欄位「{field}」", self.tab_to(lambda place: place["field"] == field, most=40) is not None)
        self.press("Control+a")
        self.page.keyboard.type(value)

    def inside(self, what):
        self.say(f"{what}，鍵盤在視窗裡", self.at()["dialog"], self.at())


def traders(url):
    people = [api(url, "residents", {"name": name, "persona": "各有各的打算"})["resident"]["id"] for name in ("阿澤", "春美", "老梁")]
    world = api(url, "worlds", {"name": "河口市集", "template": "harbor", "residents": people, "max_rounds": 5})["world"]["id"]
    api(url, f"worlds/{world}/start", {})
    return people, world


def one_choice(person):
    """A2: a resident is added and makes one choice with a chat AI. Its answers are put on the clipboard, as after copying."""
    page, url = person.page, person.url

    def carry(answer):
        person.reach("複製這段話")
        person.say("那段話在剪貼簿裡", "阿寧" in page.evaluate("() => navigator.clipboard.readText()"))
        page.evaluate("(text) => navigator.clipboard.writeText(text)", "好的：\n\n" + json.dumps(answer, ensure_ascii=False))
        person.must("用 Tab 走得到貼回答的地方", person.tab_to(lambda place: place["tag"] == "TEXTAREA", most=40) is not None)
        person.press("Control+v")
        person.wait(1.5 * CHANGE)
        person.say("等了一下，貼上的字還在", page.evaluate("() => document.activeElement.value ?? ''").startswith("好的"), person.at())

    page.goto(url)
    page.wait_for_function("() => document.querySelector('main h1')")
    person.reach("加一位居民")
    person.fill("name", "阿寧")
    person.fill("persona", "好奇，做事謹慎。")
    person.reach("加一位居民")
    person.reach("讓 AI 幫他選")
    person.inside("打開「讓 AI 幫他選」")
    person.reach("開始")
    person.inside("開始之後")
    carry({"kind": "read", "source": "roster", "intent": "想知道今天誰值班", "reason": "我剛搬來"})
    person.reach("下一步")
    person.inside("選好之後")
    carry({"open_question": "哪一天有人？", "lesson": "去之前先看排班表。", "mood": "curious"})
    person.reach("存起來")
    person.inside("存好之後")
    person.reach("完成")
    row = api(url, "life")["residents"][0]
    person.say("紀元裡有一次做完的選擇", row["completed"] == 1, row)


def an_invitation(person):
    """A4: fifty connections, and every four seconds one of them is used, every other time the very one that has the
    keyboard. Find it, look into it, change the filter, and make a connection that ends in a week."""
    page, url = person.page, person.url
    wanted, name = "連線 35", "小陳的 AI"
    traders(url)
    made = [api(url, "keys", {"label": f"連線 {number:02}", "scope": {"type": "all"}}) for number in range(1, 51)]
    for one in made[45:]:
        api(url, f"keys/{one['key']['id']}/revoke", {})
    in_turn = [secret for one in made[:30] for secret in (one["secret"], made[34]["secret"])]
    stop = threading.Event()

    def keep_changing():
        turn = 0
        while not stop.wait(CHANGE):
            ask(url, in_turn[turn % len(in_turn)], "status", {})
            turn += 1

    threading.Thread(target=keep_changing, daemon=True).start()
    in_row = lambda place: wanted in place["row"]  # noqa: E731
    ended = lambda place: "已失效" in place["text"] and place["tag"] == "BUTTON"  # noqa: E731
    try:
        page.goto(f"{url}/#/connect")
        page.wait_for_function(f"() => document.body.innerText.includes('{wanted}')")
        person.must("用 Tab 找得到第 35 條", person.tab_to(in_row) is not None)
        person.wait(2.5 * CHANGE)
        person.must("清單更新兩次之後，還停在第 35 條", in_row(person.at()))
        person.press("Enter")
        person.wait(0.7)
        person.inside("按 Enter 打開詳情")
        person.wait(1.5 * CHANGE)
        person.inside("詳情開著時清單更新")
        person.press("Escape")
        person.wait(0.5)
        person.say("按 Esc 關掉，回到第 35 條", in_row(person.at()), person.at())
        person.must("用 Shift+Tab 回到篩選", person.tab_to(ended, "Shift+Tab") is not None)
        person.press("Enter")
        person.wait(0.3)
        person.say("切換篩選之後，還停在同一顆按鈕，而且是按下的樣子", ended(person.at()) and person.at()["pressed"] == "true", person.at())
        person.wait(1.5 * CHANGE)
        person.say("再更新之後也一樣", ended(person.at()), person.at())
        person.reach("讓 AI 連進來", most=200)
        person.inside("打開表單")
        person.fill("label", name)
        person.fill("days", "7")
        person.wait(1.5 * CHANGE)
        person.say("填到一半時清單更新，填的還在", page.evaluate("() => document.activeElement.value") == "7", person.at())
        person.press("Enter")
        person.wait(1.5)
        person.inside("接著看到怎麼接")
    finally:
        stop.set()
    mine = [key for key in api(url, "keys")["keys"] if key["label"] == name]
    days = [(time.mktime(time.strptime(key["expires_at"][:19], "%Y-%m-%dT%H:%M:%S")) - time.mktime(time.gmtime())) / 86400 for key in mine]
    person.say("建立了一條，一週後失效", len(days) == 1 and 6.9 < days[0] < 7.1, days)


def a_standstill(person):
    """A5: an AI asked for somebody else's work, its world was stopped, and then all of AEON. Find out and go on."""
    page, url = person.page, person.url
    people, world = traders(url)
    theirs = next(task["id"] for task in api(url, "tasks?status=open")["tasks"] if task["resident_id"] == people[1])
    secret = api(url, "keys", {"label": "外包廠商的 AI", "scope": {"type": "resident", "world_id": world, "resident_id": people[0]}})["secret"]
    ask(url, secret, "act", {"task_id": theirs, "action": {"kind": "pass"}})
    api(url, "aeon/pause", {"reason": "嚴重警示沒有人處理，先全部停下來。"})
    page.goto(url)
    page.wait_for_function("() => document.querySelector('main h1')")
    person.must("用 Tab 走得到「警示」", person.tab_to(lambda place: place["text"].startswith("警示") and place["tag"] == "A") is not None)
    person.press("Enter")
    page.wait_for_function("() => document.querySelector('main h1')?.innerText.includes('警示')")
    person.reach("標成已處理")
    person.inside("打開「標成已處理」")
    person.fill("note", "外包廠商的 AI 想看別人的任務，已經擋下。")
    person.reach("標成已處理")
    person.inside("問要不要恢復紀元")
    person.reach("恢復紀元")
    person.inside("說還有世界停著")
    person.reach("恢復")
    overview, detail = api(url, "overview"), api(url, f"worlds/{world}")
    person.say("紀元和那個世界都在運作", not overview["aeon"]["paused"] and detail["world"]["status"] == "running", detail["world"]["status"])


WALKS = {"A2": one_choice, "A4": an_invitation, "A5": a_standstill}


def run(names):
    failed = 0
    with sync_playwright() as engine:
        browser = launch(engine)
        for name in names:
            print(name, flush=True)
            with server() as url:
                context = browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-TW", permissions=["clipboard-read", "clipboard-write"])
                person = Person(context.new_page(), url)
                try:
                    WALKS[name](person)
                except Lost:
                    pass  # What stopped it is said already.
                failed += person.failed
                context.close()
        browser.close()
    return failed


if __name__ == "__main__":
    sys.exit(1 if run(sys.argv[1:] or list(WALKS)) else 0)
