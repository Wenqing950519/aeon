"""144 residents on one notice board, with AIs in programs of their own, on a desktop and on a phone."""
from playwright.sync_api import expect, sync_playwright

from ui_browser import launch
from ui_life import OUT, OVERFLOW, actor, address, api, server, shot, viewport, visit


def change_limit(page, limit):
    page.get_by_role("button", name="活動設定", exact=True).click()
    page.get_by_text("同時最多幾位", exact=True).click()
    dialog = page.get_by_role("dialog", name="同時最多幾位")
    amount = dialog.locator("input[name=parallelism]")
    for invalid in ["0", "201", "1.5"]:
        amount.fill(invalid)
        assert not amount.evaluate("el => el.validity.valid")
    amount.fill(str(limit))
    shot(page, f"shared-life-limit-{limit}")
    dialog.locator("button[type=submit]").click()
    dialog.wait_for(state="detached")


def share(call, packet, source, **more):
    chosen = call("prepare", **address(packet), action_id="post", kind="read", source=source,
                  reason="I want to check the hours.", intent="When is it open?", **more)
    return call("commit", **address(chosen), action_id="post", result={"publish": True})


def run():
    OUT.mkdir(exist_ok=True, parents=True)
    with server() as url, sync_playwright() as pl:
        browser = launch(pl)
        page = browser.new_page(viewport={"width": 1366, "height": 768})
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.set_default_timeout(6000)
        profiles = [{"name": f"Resident {i}"} for i in range(144)]
        people = [row["id"] for row in api(url, "eras/living/import", {"version": 1, "profiles": profiles})["members"]]
        api(url, "life", {"residents": people, "enabled": True, "grant": 4, "social": True})

        first, second = actor(url, people[0], "One"), actor(url, people[1], "Two")
        done = share(first, first("next", request_id="once", max_steps=1), "roster")
        first("yield", **address(done))
        packet = second("next", request_id="once", max_steps=2)
        held = share(second, packet, "dropbox", reply_to=packet["board"][0]["id"])

        visit(page, url, "overview", ".life-entry", "dark")
        standing = page.locator(".home-standing")
        expect(standing).to_contain_text("143 位")
        expect(standing).to_contain_text(" 1 位")
        before = api(url, "life")["residents"]
        change_limit(page, 48)
        assert api(url, "life")["parallelism"] == 48 and api(url, "life")["residents"] == before
        shot(page, "shared-life-desktop")

        viewport(page, 360, 760)
        visit(page, url, "overview", ".life-entry")
        change_limit(page, 1)
        assert api(url, "life")["parallelism"] == 1 and api(url, "life")["residents"] == before
        page.get_by_role("button", name="街區留言板", exact=True).click()
        board = page.get_by_role("dialog", name="街區留言板")
        expect(board.locator(".district-post")).to_have_count(2)
        expect(board).to_contain_text("144 位居民參加")
        shot(page, "shared-life-board")
        board.get_by_role("button", name="從哪一則開始的", exact=True).click()
        expect(board.locator(".district-thread li")).to_have_count(2)
        shot(page, "shared-life-thread")
        board.get_by_role("button", name="回到全部", exact=True).click()
        board.locator(".district-post a.strong").first.click()
        page.locator(".life-current").wait_for()
        assert people[1] in page.url
        shot(page, "shared-life-author")

        second("yield", **address(held))
        visit(page, url, "overview", ".life-entry")
        expect(standing).to_contain_text("144 位")
        assert sum(row["completed"] for row in api(url, "life")["residents"]) == 2
        assert not errors and not OVERFLOW, (errors, OVERFLOW)
        browser.close()


if __name__ == "__main__":
    run()
    print("144 residents, two programs, one thread on the board, the limit changed to 48 and to 1. Desktop and phone passed.")
