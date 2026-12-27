"""One world with copies of 144 residents, picked as a whole list, with a limit on how many at once."""
from playwright.sync_api import sync_playwright

from ui_browser import launch
from ui_life import OUT, api, server


def run():
    OUT.mkdir(exist_ok=True, parents=True)
    with server() as url, sync_playwright() as pl:
        people = api(url, "eras/living/import", {"version": 1, "batch": "Bay",
                      "profiles": [{"name": f"Harbor {n}"} for n in range(144)]})["members"]
        origin = people[-1]["id"]
        sample = api(url, f"residents/{origin}/snapshots", {})["snapshot"]["id"]
        browser = launch(pl)
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        page.set_default_timeout(12000)
        errors, samples = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda req: samples.append(req.url) if req.url.endswith("/snapshots") else None)

        def click(text):
            page.get_by_role("button", name=text, exact=True).click()

        page.goto(url + "/#/residents")
        click("更多")
        page.get_by_text("一次選多位", exact=True).click()
        click("整批選取")
        assert page.get_by_role("button", name="放入世界").is_enabled()
        click("放入世界")
        page.locator(".pick-people").wait_for()
        picked = page.locator(".pick-people [name=residents]:checked")
        assert picked.count() == 144
        click("全部清除")
        assert not picked.count()
        click("全選")
        for name in ["procurement", "freeform", "harbor"]:
            page.locator(f"label:has(input[name=template][value={name}])").click()
            assert picked.count() == 144
        page.locator("dialog input[name=name]").fill("共同海灣")
        page.locator("dialog details.form-part > summary").click()
        page.locator("dialog select[name=condition]").select_option("full")
        page.locator("dialog input[name=parallelism]").fill("24")
        assert not samples
        page.locator(".world-roster-heading").evaluate("e => e.scrollIntoView({block: 'start'})")
        page.screenshot(path=OUT / "world-large-create.png", animations="disabled")
        page.set_viewport_size({"width": 360, "height": 780})
        assert page.locator("dialog .overlay-body").evaluate("n => n.scrollWidth <= n.clientWidth + 1")
        page.locator(".study-samples select").first.select_option(origin)
        page.locator(f"select[name='sample.{origin}']").select_option(sample)
        assert page.locator("dialog .overlay-body").evaluate("n => n.scrollWidth <= n.clientWidth + 1")
        page.set_viewport_size({"width": 1280, "height": 800})
        assert len(samples) == 1
        click("開這個世界")
        page.locator(".world .seat").first.wait_for()
        assert page.locator(".world .seat").count() == 144
        world = page.url.split("/")[-1]
        detail = api(url, "worlds/" + world)
        assert detail["world"]["limits"]["parallelism"] == 24
        assert all(row["resident_id"].startswith("copy_") for row in detail["people"])
        assert api(url, f"residents/{origin}/snapshots")["branches"][0]["snapshot_id"] == sample
        assert detail["world"]["status"] == "running"
        page.locator(".world-capacity button").click()
        page.locator("dialog input[name=parallelism]").fill("48")
        page.locator("dialog button[type=submit]").click()
        page.locator(".world-capacity").filter(has_text="48 位").wait_for()
        new = api(url, "worlds/" + world)
        assert new["world"]["limits"]["parallelism"] == 48
        assert [row["resident_id"] for row in new["people"]] == [row["resident_id"] for row in detail["people"]]
        assert len(samples) == 1
        page.reload()
        page.locator(".world-capacity").filter(has_text="48 位").wait_for()
        page.locator(".board-main .table-wrap").wait_for()
        assert page.locator(".board-main .table-wrap").evaluate("n => n.clientHeight > 100")
        page.screenshot(path=OUT / "world-large-running.png", animations="disabled")
        page.set_viewport_size({"width": 360, "height": 780})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.screenshot(path=OUT / "world-large-mobile.png", animations="disabled")
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    run()
    print("Same 144 research residents retained at limits 24 and 48, one requested sample, no extra snapshot requests")
