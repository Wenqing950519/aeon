"""Multiple tabs and one throwaway dashboard. Run with python -B test/ui_spaces.py."""
from playwright.sync_api import expect, sync_playwright
from life_server import server
from ui_browser import launch


def check(browser, url):
    context = browser.new_context(viewport={"width": 1280, "height": 800})
    daily = context.new_page()
    page = context.new_page()
    selector = page.locator(".space-current")
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.set_default_timeout(5000)
    page.goto(url + "/#/overview")
    expect(selector).to_contain_text("紀元一")
    daily.goto(url + "/#/overview")

    def press(name):
        page.locator("dialog[open]").last.get_by_role("button", name=name, exact=True).click()

    def row(name):
        return page.locator(".space-row").filter(has_text=name)

    def send(name, action):
        page.locator("dialog input[name=name]").fill(name)
        press(action)

    page.get_by_role("button", name="新增紀元", exact=True).click()
    send("山城", "建立並切換")
    expect(selector).to_contain_text("山城")
    expect(selector).to_have_accessible_name("切換紀元，目前是研究紀元 山城")
    study = page.url
    assert "?space=" in study and study.endswith("#/overview")
    expect(daily.locator(".space-current")).to_contain_text("紀元一")
    peer = context.new_page()
    peer.goto(study)
    expect(peer.locator(".space-current")).to_contain_text("山城")
    selector.focus()
    page.keyboard.press("Enter")
    expect(row("紀元一").locator("button")).to_have_count(0)
    row("山城").get_by_text("改名").click()
    long_name = "R" * 40
    send(long_name, "儲存名稱")
    expect(selector).to_contain_text(long_name)
    expect(peer.locator(".space-current")).to_contain_text(long_name)
    expect(row(long_name)).to_be_visible()
    for width in [1440, 1024, 768, 390, 320]:
        page.set_viewport_size({"width": width, "height": 740})
        assert page.evaluate("""() => ['.shell', '.space-tools', '.overlay-body'].every(s => {
            const node = document.querySelector(s); return node.scrollWidth <= node.clientWidth + 1;
        })"""), width
    page.keyboard.press("Escape")
    expect(selector).to_be_focused()
    selector.click()
    page.locator("dialog a", has_text="紀元一").click()
    expect(selector).to_contain_text("紀元一")
    selector.click()
    row(long_name).get_by_text("封存", exact=True).click()
    press("確認封存")
    expect(row(long_name)).to_contain_text("已封存")
    expect(row(long_name).locator("a")).to_have_count(0)
    expect(peer.locator("main")).to_contain_text("已封存", timeout=9000)
    assert peer.url == study
    page.goto(study)
    expect(page.locator("main")).to_contain_text("已封存")
    expect(page.locator("nav")).to_have_count(0)
    page.get_by_role("button", name="恢復", exact=True).click()
    expect(selector).to_contain_text(long_name)
    page.goto(url + "/?space=missing#/residents")
    expect(page.locator("nav")).to_have_count(0)
    page.get_by_role("link", name="回到紀元一").click()
    expect(selector).to_contain_text("紀元一")
    page.route("**/api/spaces", lambda route: route.abort())
    page.goto(study)
    expect(page.locator("main")).to_contain_text("無法確認目前的紀元")
    expect(page.locator("nav")).to_have_count(0)
    assert page.url == study
    page.unroute("**/api/spaces")
    page.get_by_role("button", name="再試一次", exact=True).click()
    expect(selector).to_contain_text(long_name)
    assert not errors, errors
    context.close()
    print("Space switching, multiple tabs, recovery and layout checks passed.")


if __name__ == "__main__":
    with server() as origin, sync_playwright() as pw:
        check(launch(pw), origin)
