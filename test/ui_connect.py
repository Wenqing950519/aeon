"""讓 AI 連進來, from the form to the list, with the mouse and with the keyboard alone, on a throwaway AEON.

python -B test/ui_connect.py
"""
import json
import sys

from playwright.sync_api import TimeoutError as PlaywrightTimeout, sync_playwright

from life_server import api, server
from ui_browser import launch

ADD = "讓 AI 連進來"
MAKE = "建立連線"


def people(url, count):
    return [api(url, "residents", {"name": f"居民{index}", "persona": "喜歡慢慢來。"})["resident"]["id"] for index in range(1, count + 1)]


def life(url, person):
    return next(row for row in api(url, "life")["residents"] if row["resident_id"] == person)


class Page:
    def __init__(self, page, url):
        self.page, self.url, self.visits = page, url, 0
        self.trouble = []
        page.on("pageerror", lambda error: self.trouble.append(str(error)))

    def visit(self, path="connect"):
        self.visits += 1
        self.page.goto(f"{self.url}/?visit={self.visits}#/{path}")
        self.page.wait_for_function("() => document.querySelector('main h1') && !document.querySelector('main .loading')")

    def form(self, path="connect?new=1&life=1"):
        self.visit(path)
        self.page.get_by_role("dialog", name=ADD).wait_for()

    def said(self):
        return self.page.locator(".invite-said").inner_text()

    def make(self):
        self.page.get_by_role("button", name=MAKE, exact=True).click()

    def expect_keyboard_on(self, wanted):
        """A window gives the keyboard back a moment after it is gone."""
        name = "(document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent.trim())"
        try:
            self.page.wait_for_function(f"(wanted) => {name}.startsWith(wanted)", arg=wanted, timeout=2000)
        except PlaywrightTimeout:
            raise AssertionError(f"the keyboard is on {self.page.evaluate(name)[:60]!r} and not on {wanted!r}") from None


def a_lost_answer(at):
    """The network breaks after AEON did what was asked. Pressing the button again must not do it twice."""
    person = people(at.url, 1)[0]
    at.form()
    at.page.route("**/api/keys", lambda route: (route.fetch(), route.abort()) if route.request.method == "POST" else route.continue_(), times=1)
    at.make()
    at.page.locator(".overlay-foot .field-error", has_text="連不上紀元").wait_for()
    assert life(at.url, person)["remaining"] == 5
    at.make()
    at.page.get_by_role("dialog", name="接上「我的 AI」").wait_for()
    assert life(at.url, person)["remaining"] == 5, "the steps came twice"
    keys = api(at.url, "keys")["keys"]
    assert len(keys) == 1, f"{len(keys)} connections instead of one"
    code = api(at.url, "keys")["keys"][0]["code_until"]
    assert code and keys[0]["last_seen"] is None


def a_name_of_spaces(at):
    person = people(at.url, 1)[0]
    at.form()
    name = at.page.get_by_label("這條連線叫什麼")
    name.fill("   ")
    at.make()
    at.page.locator(".overlay-foot .field-error", has_text="請填寫這一欄").wait_for()
    assert name.evaluate("(node) => node === document.activeElement && node.getAttribute('aria-invalid') === 'true'")
    assert life(at.url, person)["remaining"] == 0 and not api(at.url, "keys")["keys"]


def the_words_follow_the_choice(at):
    people(at.url, 2)
    at.form()
    number = at.page.locator("[name=steps]")
    assert at.page.get_by_label("最多選幾次").count() == 1 and "最多選 5 次" in at.said()
    at.page.get_by_text("更多設定").click()
    at.page.get_by_role("switch", name="不限次數").check()
    assert at.page.get_by_label("先給幾步").count() == 1
    assert "不限次數" in at.said() and "先給 5 步，用完就停" in at.said()
    number.fill("3")
    at.make()
    at.page.get_by_role("dialog", name="接上「我的 AI」").wait_for()
    key = api(at.url, "keys")["keys"][0]
    rows = api(at.url, "life")["residents"]
    assert key["step_limit"] is None and [(row["remaining"], row["continuous"]) for row in rows] == [(3, False)] * 2


def another_choice(at):
    """What was filled in for a choice that was given up neither stops the form nor is sent."""
    chosen = people(at.url, 13)[4]
    at.form()
    who = at.page.locator("[name=person]")
    who.select_option("group")
    at.page.locator("[name=amount]").fill("999")
    who.select_option(chosen)
    at.make()
    at.page.get_by_role("dialog", name="接上「我的 AI」").wait_for()
    key = api(at.url, "keys")["keys"][0]
    assert key["scope"]["resident_id"] == chosen, key["scope"]
    assert [row["resident_id"] for row in api(at.url, "life")["residents"] if row["enabled"]] == [chosen]


def the_keyboard_stays(at):
    """Whoever works with the keyboard goes on from the same place, whatever changes in the list meanwhile."""
    connect = lambda label: api(at.url, "keys", {"label": label, "scope": {"type": "all"}})
    keys = at.page.keyboard
    for label in ("書房的電腦", "小陳的 AI"):
        connect(label)
    at.visit()
    at.page.get_by_role("button", name="已失效 0").focus()
    keys.press("Enter")
    at.expect_keyboard_on("已失效 0")
    keys.press("Shift+Tab")
    keys.press("Enter")
    at.expect_keyboard_on("還能用 2")

    at.page.locator("tr.is-link", has_text="書房的電腦").focus()
    connect("剛剛加的")
    at.page.locator("tr.is-link", has_text="剛剛加的").wait_for()
    at.expect_keyboard_on("書房的電腦")
    keys.press("Enter")
    at.page.get_by_role("dialog", name="書房的電腦").wait_for()
    keys.press("Escape")
    at.expect_keyboard_on("書房的電腦")

    at.page.get_by_role("button", name=ADD).focus()
    keys.press("Enter")
    at.page.get_by_role("dialog", name=ADD).wait_for()
    keys.press("Escape")
    at.expect_keyboard_on(ADD)
    keys.press("Enter")
    at.page.get_by_role("button", name=MAKE, exact=True).focus()
    keys.press("Enter")
    at.page.get_by_role("dialog", name="接上「我的 AI」").get_by_role("button", name="完成").focus()
    keys.press("Enter")
    at.expect_keyboard_on(ADD)

    at.page.locator("tr.is-link", has_text="書房的電腦").focus()
    keys.press("Enter")
    at.page.get_by_role("button", name="收回", exact=True).focus()
    keys.press("Enter")
    at.page.get_by_role("dialog", name="要收回「書房的電腦」嗎？").get_by_role("button", name="收回", exact=True).focus()
    keys.press("Enter")
    at.page.get_by_role("button", name="已失效 1").wait_for()
    assert at.page.evaluate("() => document.activeElement.localName") == "main", "the row is gone, so the keyboard goes on from the page"


A_FORM = """async () => {
  const { numberField, openForm, passwordField, textField } = await import('/js/forms.mjs');
  const { h } = await import('/js/ui.mjs');
  const unused = textField({ name: 'unused', label: '用不到的' });
  unused.hidden = true;
  unused.querySelector('input').disabled = true;
  window.sent = [];
  openForm({ title: '試填', action: '送出', onSubmit: async (values) => { window.sent.push(values); }, fields: [
    passwordField({ name: 'password', label: '密碼', autocomplete: 'new-password', min: 8 }), unused,
    h('details', null, h('summary', null, '更多'),
      numberField({ name: 'count', label: '幾步', min: 1, max: 5, value: 9 }), textField({ name: 'note', label: '備註', value: '  ' })),
  ] });
}"""


def a_form_with_everything(at):
    """A password on show, a field that is switched off and two that are folded away, together in one form."""
    at.visit()
    at.page.evaluate(A_FORM)
    form = at.page.get_by_role("dialog", name="試填")
    password, count, note = (form.locator(f"[name={name}]") for name in ("password", "count", "note"))
    send = form.get_by_role("button", name="送出")
    here = "(node) => node === document.activeElement"
    password.fill("  短短的密碼 ")
    form.get_by_role("button", name="顯示密碼").click()
    send.click()
    assert count.is_visible() and count.evaluate(here), "the browser has nothing to point at"
    assert count.evaluate("(node) => node.validationMessage") == "請填 1 到 5 之間的數字。"
    count.fill("3")
    form.locator("summary").click()
    send.click()
    form.locator(".field-error", has_text="請填寫這一欄。").wait_for()
    assert note.is_visible() and note.evaluate(here) and note.get_attribute("aria-invalid") == "true"
    assert password.get_attribute("type") == "password", "what was on show is hidden again once it is sent"
    note.fill("好")
    send.click()
    form.wait_for(state="detached")
    assert at.page.evaluate("() => window.sent") == [{"password": "  短短的密碼 ", "count": 3, "note": "好"}]


def run():
    failed = 0
    checks = [a_lost_answer, a_name_of_spaces, the_words_follow_the_choice, another_choice, the_keyboard_stays, a_form_with_everything]
    with sync_playwright() as pw:
        browser = launch(pw)
        for check in checks:
            with server() as url:
                context = browser.new_context(viewport={"width": 1440, "height": 900}, locale="zh-TW", timezone_id="Asia/Taipei", permissions=["clipboard-read", "clipboard-write"])
                page = context.new_page()
                page.set_default_timeout(6000)
                at = Page(page, url)
                try:
                    check(at)
                    assert not at.trouble, json.dumps(at.trouble, ensure_ascii=False)
                    print(f"ok    {check.__name__}", flush=True)
                except Exception as error:  # Every check is told, whatever stops one of them.
                    failed += 1
                    print(f"FAIL  {check.__name__}: {str(error)[:600]}", flush=True)
                context.close()
        browser.close()
    return failed


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(1 if run() else 0)
