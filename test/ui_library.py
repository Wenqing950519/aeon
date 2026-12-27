"""Library navigation, previews and curation on a disposable AEON."""
from playwright.sync_api import expect, sync_playwright

from life_server import api, server
from ui_browser import launch
from ui_exploration import agent
from ui_life import address


def reading(page, url):
    shelf = page.get_by_role("region", name="書架", exact=True)
    library = api(url, "library")
    original = next(book for book in library["books"] if book["kind"] == "reading" and book["builtin"])
    expect(shelf.get_by_role("heading", name=original["title"])).to_be_visible()
    shelf.get_by_role("button", name="預覽閱讀").first.click()
    panel = page.get_by_role("dialog", name=original["title"])
    expect(panel.get_by_role("button", name="上一頁")).to_be_disabled()
    expect(panel.get_by_role("status")).to_have_text(f"第 1 / {original['pages']} 頁")
    first = panel.locator(".library-text").text_content()
    panel.get_by_role("button", name="下一頁").click()
    expect(panel.get_by_role("status")).to_have_text(f"第 2 / {original['pages']} 頁")
    assert panel.locator(".library-text").text_content() != first
    panel.get_by_role("button", name="上一頁").click()
    expect(panel.locator(".library-text")).to_have_text(first)
    page.keyboard.press("Escape")
    expect(panel).to_have_count(0)
    assert api(url, "library")["progress"] == library["progress"]
    return original


def curation(page):
    shelf = page.get_by_role("region", name="書架", exact=True)
    resources = page.get_by_role("region", name="學習入口", exact=True)
    shelf.get_by_role("button", name="新增教材").click()
    form = page.get_by_role("dialog", name="新增教材")
    form.get_by_label("標題").fill("自訂教材")
    form.get_by_label("正文").fill("<img src=x onerror=alert(1)>\n" + "用一份原稿比對不同版本。" * 130)
    form.get_by_role("button", name="上架").click()
    added = shelf.get_by_role("listitem").filter(has_text="自訂教材")
    added.get_by_role("button", name="預覽閱讀").click()
    panel = page.get_by_role("dialog", name="自訂教材")
    expect(panel.locator(".library-text")).to_contain_text("<img src=x onerror=alert(1)>")
    expect(panel.locator("img")).to_have_count(0)
    page.keyboard.press("Escape")
    added.get_by_role("button", name="下架").click()
    page.get_by_role("dialog").get_by_role("button", name="確認下架").click()
    expect(added).to_have_count(0)

    entry = resources.get_by_role("listitem").filter(has_text="Z-Library")
    expect(entry).to_have_count(1)
    expect(entry.get_by_role("link")).to_have_count(0)
    resources.get_by_role("button", name="新增學習入口").click()
    form = page.get_by_role("dialog", name="新增學習入口")
    form.get_by_label("標題").fill("開放教材索引")
    source = form.get_by_label("來源網址")
    for unsafe in ["http://example.com/guide", "https://127.0.0.1/guide", "https://example.com@other.org/guide"]:
        source.fill(unsafe)
        form.get_by_role("button", name="上架").click()
        expect(form.get_by_role("alert")).to_contain_text("https")
    source.fill("https://example.com/guide")
    form.get_by_label("建議查詢詞").fill("公開教材")
    form.get_by_role("button", name="上架").click()
    added = resources.get_by_role("listitem").filter(has_text="開放教材索引")
    expect(added.get_by_role("link")).to_have_attribute("href", "https://example.com/guide")
    expect(added).to_contain_text("公開教材")
    page.get_by_role("navigation", name="主選單").get_by_role("link", name="活動紀錄").click()
    expect(page.get_by_text("管理員在圖書館上架「開放教材索引」")).to_be_visible()
    expect(page.get_by_text("管理員從圖書館下架「自訂教材」")).to_be_visible()
    page.get_by_role("navigation", name="主選單").get_by_role("link", name="圖書館").click()


def resident_progress(page, url, original, resident):
    exploration = api(url, "explorations", {"resident_ids": [resident], "minutes": 5, "grant": 3})
    key = agent(url, "connect", {"code": exploration["code"]})["key"]
    packet = agent(url, "life_next", {"request_id": "reader", "max_steps": 3, "capabilities": ["offline"]}, key)
    assert "library" in packet["discovery"]["tools"] and "search" not in packet["discovery"]["tools"]
    tool = {"action": "library", "book_id": original["id"]}
    for number in [1, 2]:
        action = f"library-reading-{number}"
        work = agent(url, "life_prepare", dict(**address(packet), action_id=action, kind="discover", tool=tool,
                                               reason="想知道如何比對版本。", intent="讀一頁館藏。"), key)
        packet = agent(url, "life_commit", dict(**address(work), action_id=action,
                                                result={"open_question": "還有哪些版本？"}), key)
        assert packet["discovery"]["status"] == "ok" and packet["discovery"]["page"] == number
    card = page.get_by_role("listitem").filter(has_text=original["title"])
    details = card.get_by_text("居民閱讀進度", exact=False)
    details.wait_for(timeout=10000)
    details.click()
    expect(card.get_by_text("書蟲", exact=True)).to_be_visible()
    expect(card).to_contain_text(f"第 2 / {original['pages']} 頁")


def research_and_mobile(page, url, original):
    page.set_viewport_size({"width": 320, "height": 715})
    page.goto(url + "/#/overview")
    nav = page.get_by_role("navigation", name="主選單").get_by_role("link", name="圖書館", exact=True)
    expect(nav).to_be_visible()
    page.get_by_role("main").get_by_role("link", name="圖書館", exact=True).click()
    page.get_by_role("listitem").filter(has_text=original["title"]).get_by_role("button", name="預覽閱讀").click()
    expect(page.locator(".library-text")).to_be_visible()
    assert page.evaluate("""() => ['.sheet', '.library', '.overlay-body', '.overlay-foot'].every(s => {
        const node = document.querySelector(s); return node.scrollWidth <= node.clientWidth + 1;
    })""")
    space = api(url, "spaces", {"name": "圖書館研究"})["space"]["id"]
    page.goto(f"{url}/?space={space}#/overview")
    expect(page.get_by_role("heading", name="首頁")).to_be_visible()
    expect(page.get_by_role("link", name="圖書館", exact=True)).to_have_count(0)
    page.goto(f"{url}/?space={space}#/library")
    expect(page.get_by_role("heading", name="找不到這一頁。")).to_be_visible()


def run():
    with server() as url, sync_playwright() as playwright:
        browser = launch(playwright)
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        page.set_default_timeout(8000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        api(url, "residents", {"name": "書蟲"})
        resident = api(url, "residents/names")["residents"][0]["id"]
        page.goto(url + "/#/overview")
        page.get_by_role("main").get_by_role("link", name="圖書館", exact=True).click()
        expect(page.get_by_role("heading", name="圖書館", exact=True)).to_be_visible()
        original = reading(page, url)
        curation(page)
        resident_progress(page, url, original, resident)
        research_and_mobile(page, url, original)
        assert not errors, errors
        browser.close()
    print("Library navigation, preview, curation, resident progress and 320px layout passed.")


if __name__ == "__main__":
    run()
