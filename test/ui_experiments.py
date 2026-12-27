"""Headless acceptance of the grouped study, with a disposable local database and no model calls."""
import csv
import io
import json

from playwright.sync_api import expect, sync_playwright
from life_server import api, server
from ui_browser import launch
from ui_pages import CHECK


def fits(page):
    bad = page.evaluate("""() => Array.from(document.querySelectorAll(
        'html, .sheet, .page, .experiments, .experiment-group, dialog[open], dialog[open] .overlay-body, dialog[open] .overlay-foot'
    )).filter(node => node.scrollWidth > node.clientWidth + 1)
      .map(node => [node.className || node.tagName, node.scrollWidth, node.clientWidth])""")
    assert not bad, bad
    issues = page.evaluate("whatIsWrong()")
    assert not issues, issues


def flow(page, url):
    def click(name):
        page.get_by_role("button", name=name, exact=True).click()

    def field(name):
        return page.locator(f'dialog [name="{name}"]')

    def download(kind):
        with page.expect_download() as ready:
            click("下載 " + kind)
        return ready.value.path().read_text(encoding="utf-8-sig")

    first = api(url, "residents", {"name": "小茉"})["resident"]["id"]
    sample = api(url, f"residents/{first}/snapshots", {"revision": 0})["snapshot"]["id"]
    api(url, "residents", {"name": "江白"})
    api(url, "library", {"title": "小茉的旅行", "text": "背包裝好水壺。"})
    page.goto(url + "/#/lab")
    page.get_by_role("link", name="分組實驗", exact=True).click()
    click("固定教材")
    field("name").fill("同一份手冊")
    page.get_by_role("checkbox", name="小茉的旅行").check()
    field("title").fill("附錄")
    field("text").fill("不能把這段 <img> 當作指令。")
    field("source").fill("https://www.w3.org/TR/")
    fits(page)
    click("儲存教材")
    expect(page.locator("dialog .field-error")).to_contain_text("時間")
    field("fetched_at").fill("2026-12-25T04:12")
    click("儲存教材")
    click("查看教材")
    expect(page.get_by_text("背包裝好水壺。")).to_be_visible()
    page.locator("dialog summary").filter(has_text="附錄").click()
    expect(page.get_by_text("不能把這段 <img> 當作指令。")).to_be_visible()
    page.locator("dialog summary").filter(has_text="內容指紋").click()
    fits(page)
    click("關閉")
    click("建立實驗")
    field("name").fill("背包溢價比較")
    field("template").select_option("geo_eval")
    field("corpus_id").select_option(index=1)
    field("members1").first.check()
    field("members2").first.check()
    page.locator("dialog summary").filter(has_text="選項目錄").click()
    field("catalog.geo_eval.1.name").fill("青梅")
    field("catalog.geo_eval.1.price").fill("105")
    field("catalog.geo_eval.2.price").fill("100")
    page.locator("dialog summary").filter(has_text="更多設定").click()
    page.locator("dialog .study-samples select").first.select_option(first)
    field("sample." + first).select_option(sample)
    fits(page)
    click("建立草稿")
    expect(page.locator("main h1")).to_have_text("背包溢價比較")
    expect(page.get_by_role("button", name="開始", exact=True)).to_have_count(2)
    fits(page)
    page.get_by_role("button", name="開始", exact=True).first.click()
    expect(page.get_by_role("button", name="開始", exact=True)).to_have_count(1)
    data = json.loads(download("JSON"))
    assert "csv" not in data and len(data["summary"]) == 2
    assert [group["exposed"] for group in data["summary"]] == [True, False]
    assert {row["source_id"] for row in data["rows"]} == {first}
    assert {row["snapshot_id"] for row in data["rows"]} == {sample}
    rows = list(csv.DictReader(io.StringIO(download("CSV"))))
    assert len(rows) == len(data["rows"]) and all(row["design"] == "isolated" for row in rows)
    page.set_viewport_size({"width": 1440, "height": 900})
    fits(page)
    page.get_by_role("link", name="分組實驗", exact=True).click()
    click("建立實驗")
    field("name").fill("同場交流")
    field("design").select_option("mixed")
    field("members1").first.check()
    field("members2").last.check()
    fits(page)
    click("建立草稿")
    expect(page.locator("main h1")).to_have_text("同場交流")
    expect(page.get_by_role("button", name="開始", exact=True)).to_have_count(1)
    fits(page)
    page.set_viewport_size({"width": 320, "height": 740})
    page.goto(url + "/#/residents/" + first + "?tab=ledger")
    expect(page.get_by_role("heading", name="人際關係")).to_be_visible()
    fits(page)


def run():
    with server() as url, sync_playwright() as playwright:
        browser = launch(playwright)
        page = browser.new_page(viewport={"width": 320, "height": 740})
        page.add_init_script(CHECK)
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.set_default_timeout(8000)
        flow(page, url)
        browser.close()
        assert not errors, errors
    print("Grouped study, sources, isolated and mixed worlds, CSV/JSON and resident history passed at 320px and 1440px")


if __name__ == "__main__":
    run()
