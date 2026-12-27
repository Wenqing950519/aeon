"""Lifecycle of user-named eras in an isolated browser and database."""
import json
from playwright.sync_api import sync_playwright
from ui_browser import launch
from ui_life import api, server, OUT


def run():
    OUT.mkdir(exist_ok=True, parents=True)
    with server() as url, sync_playwright() as pl:
        browser = launch(pl)
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.set_default_timeout(4000)
        api(url, "residents", {"name": "白露"})
        page.goto(url + "/#/residents")

        def click(name):
            page.get_by_role("button", name=name, exact=True).click()

        def pick(name):
            click("更多")
            page.get_by_text(name, exact=True).click()

        def send():
            page.locator("dialog button[type=submit]").last.click()

        def create(name, kind):
            page.locator("dialog input[name=name]").fill(name)
            page.locator(f"dialog label:has(input[name=kind][value={kind}])").click()
            if kind == "blank":
                page.locator("dialog input[name=count]").fill("60")
            send()
            page.locator(".era-library").wait_for()

        pick("新增實驗用的名單")
        create("港務局", "profiles")
        page.get_by_role("button", name="貼上名單", exact=True).first.click()
        profiles = [{"name": "舟", "persona": "愛寫信"}, {"name": "穀", "persona": "喜歡收集船票"}]
        page.locator("dialog input[type=file]").set_input_files({"name": "test.json", "mimeType": "application/json",
                                                                 "buffer": json.dumps(profiles).encode()})
        page.wait_for_function("() => document.querySelector('dialog textarea').value.includes('name')")
        send()
        click("加入這 2 位")
        page.get_by_text("喜歡收集船票", exact=True).wait_for()
        page.locator(".era-library input[type=checkbox]").first.check()
        with page.expect_download() as download:
            click("存成檔案")
        assert len(json.loads(download.value.path().read_text(encoding="utf-8"))["profiles"]) == 1
        click("移出名單")
        send()
        page.locator(".era-library input[type=checkbox]").nth(1).wait_for(state="detached")
        page.locator('[title="切換紀元"]').click()
        click("新增紀元")
        create("新生", "blank")
        click("增加空白居民")
        page.locator("dialog input[name=count]").fill("3")
        send()
        page.get_by_text("空白 63", exact=True).wait_for()
        page.screenshot(path=OUT / "era-library.png")
        pick("重新命名")
        page.locator("dialog input[name=name]").fill("新生 2")
        send()
        page.locator('[title="切換紀元"]').filter(has_text="新生 2").wait_for()
        page.goto(url + "/#/worlds?new=1")
        page.locator(".pick-people").wait_for()
        for group in page.locator(".pick-people details").all():
            if group.get_attribute("open") is None:
                group.locator("summary").click()
            if not group.locator("input").first.is_checked():
                group.locator("label:has(input)").first.click()
        assert page.locator(".pick-people input:checked").count() == 3
        assert page.locator("select[name=condition] option[value=original]").is_disabled()
        page.locator("dialog input[name=name]").fill("三個來源")
        page.screenshot(path=OUT / "era-world.png")
        click("開這個世界")
        page.locator(".seat").first.wait_for()
        assert "新生 2" in page.locator(".seat").all_inner_texts()[-1]
        page.goto(url + "/#/residents")
        page.locator('[title="切換紀元"]').click()
        page.locator(".era-choice").filter(has_text="新生 2").click()
        pick("刪除這份名單")
        page.locator("dialog input[name=name]").fill("新生 2")
        send()
        page.locator(".roster").wait_for()
        assert len(api(url, "eras")["eras"]) == 2
        for start, size in ((1, 23), (24, 24), (48, 96)):
            click("貼上名單")
            people = [{"name": f"Maya {i}", "preferences": ["I enjoy field trips."],
                       "training": ["Keep a journal."]} for i in range(start, start + size)]
            page.locator("dialog textarea").fill(json.dumps(people))
            send()
            page.locator("dialog input[name=batch]").fill(f"Wave {start}")
            click(f"加入這 {size} 位")
            click("先不用")
            page.locator("dialog").first.wait_for(state="detached")
        assert len(api(url, "life")["residents"]) == 144
        page.goto(url + "/#/overview")
        click("活動設定")
        page.get_by_text("每位居民的活動設定", exact=True).click()
        click("全選")
        assert page.locator("dialog input[name=residents]:checked").count() == 144
        page.locator("dialog input[name=amount]").fill("48")
        click("自動挑")
        assert page.locator("dialog input[name=residents]:checked").count() == 48
        page.locator("dialog select[name=mode]").select_option("exclusive")
        page.locator("dialog input[name=grant]").fill("4")
        page.locator("dialog select[name=budget]").select_option("continuous")
        page.screenshot(path=OUT / "era-selection.png")
        send()
        page.locator("dialog").wait_for(state="detached")
        assert sum(x["enabled"] and x["continuous"] for x in api(url, "life")["residents"]) == 48
        page.set_viewport_size({"width": 360, "height": 760})
        page.goto(url + "/#/residents")
        pick("一次選多位")
        page.locator("dialog summary").filter(has_text="Wave 24").locator("..").get_by_role("button").click()
        click("退休")
        click("確認退休")
        page.locator("dialog").first.wait_for(state="detached")
        assert len(api(url, "life")["residents"]) == 120
        page.locator('[title="切換紀元"]').click()
        page.screenshot(path=OUT / "era-mobile.png", animations="disabled")
        page.locator(".era-choice").filter(has_text="港務局").click()
        page.locator(".era-library").wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.screenshot(path=OUT / "era-mobile-library.png")
        print("Mixed world, library CRUD, 144 originals, 48 selected, 24 retired and 360px viewport passed")
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    run()
