"""Replay previously chosen actions on an isolated server, including the actual form and report."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "test"))
from life_server import api, server
from playwright.sync_api import expect, sync_playwright
from ui_browser import launch
from ui_exploration import agent, custom_instruction
from ui_life import address

OUT = ROOT / "test-results" / "individual"
OUT.mkdir(exist_ok=True, parents=True)
CASE = json.loads(Path(__file__).with_name("case.json").read_text(encoding="utf-8"))


def play(url, key, roster, book_id):
    scores = []
    for n, choice in enumerate(CASE["choices"]):
        if isinstance(choice, int):
            rid = roster[choice]
            packet = agent(url, "life_next", {"request_id": f"visit-{choice}", "resident_id": rid,
                                                "max_steps": 12, "capabilities": ["offline"]}, key)
            assert packet["resident_id"] == rid
            expected = CASE["instruction"] if choice == 0 else ""
            assert packet["discovery"]["instruction"] == expected
            continue
        if choice == "leave":
            assert agent(url, "life_yield", address(packet), key)["released"]
            continue
        data = dict(choice)
        result = data.pop("result", {})
        if data.get("tool", {}).get("action") == "library":
            data["tool"]["book_id"] = book_id
        action_id = f"turn-{n}"
        data.setdefault("kind", "discover")
        prepared = agent(url, "life_prepare", dict(**address(packet), action_id=action_id, **data), key)
        receipt = agent(url, "life_commit", dict(**address(prepared), action_id=action_id, result=result), key)
        assert receipt["outcome"] == "ok"
        if data.get("tool", {}).get("action") == "compute":
            scores.append(receipt["discovery"]["output"])
        packet = receipt["next"]
        assert packet["discovery"]["instruction"] == expected
    assert scores == [12, 8, 14, 9]


def run():
    with server() as url, sync_playwright() as pl:
        roster = [api(url, "residents", {"name": name})["resident"]["id"] for name in ["莉莉", "晴嵐"]]
        book = api(url, "library", CASE["reading"])["book"]
        browser = launch(pl)
        page = browser.new_page(viewport={"width": 1280, "height": 1150}, color_scheme="dark")
        page.set_default_timeout(9000)
        page.add_init_script("navigator.clipboard.writeText = async () => {}")
        page.goto(url + "/?space=daily#/overview")
        page.get_by_role("button", name="開始限時探索", exact=True).click()
        page.get_by_role("button", name="1 小時", exact=True).click()
        page.get_by_text("選居民與自訂指示", exact=True).click()
        custom_instruction(page, roster[0]).fill(CASE["instruction"])
        page.locator("dialog").screenshot(path=OUT / "form.png", animations="disabled")
        page.get_by_text("進階設定", exact=True).click()
        page.locator("input[name=compute]").check()
        with page.expect_response(lambda r: r.url.endswith("/api/explorations") and r.request.method == "POST") as sent:
            page.locator("dialog button[type=submit]").click()
        made = sent.value.json()
        sid = made["session"]["id"]
        assert made["session"]["instructions"] == {roster[0]: CASE["instruction"]}
        key = agent(url, "connect", {"code": made["code"]})["key"]
        play(url, key, roster, book["id"])
        api(url, f"explorations/{sid}/stop", {})
        report = api(url, f"explorations/{sid}")["report"]
        people = {entry["name"]: entry for entry in report["people"]}
        lily, other = people["莉莉"], people["晴嵐"]
        assert lily["outcomes"]["notes"] == lily["outcomes"]["lessons"]["pending"] == 1
        assert lily["instruction"] == CASE["instruction"] and not other["instruction"]
        assert len(lily["actions"]) == 6 and len(other["actions"]) == 2
        note = next(a["note"]["text"] for a in lily["actions"] if a.get("note"))
        lesson = next(a["lesson"] for a in lily["actions"] if a.get("lesson"))
        assert note not in json.dumps(other, ensure_ascii=False)
        page.close()
        page = browser.new_page(viewport={"width": 1280, "height": 1150}, color_scheme="dark")
        page.set_default_timeout(12000)
        page.goto(url + "/?space=daily#/overview")
        page.get_by_role("button", name="探索紀錄", exact=True).click()
        resident = page.locator(".explore-person").filter(has_text="莉莉")
        resident.locator("summary").first.click()
        expect(resident).to_contain_text(CASE["instruction"])
        expect(resident).to_contain_text(note)
        expect(resident).to_contain_text(lesson["text"])
        resident.locator("summary").first.evaluate("e => e.scrollIntoView({block:'start'})")
        page.locator("dialog").screenshot(path=OUT / "results.png", animations="disabled")
        page.set_viewport_size({"width": 360, "height": 780})
        assert page.locator(".explore-person").first.evaluate("e => e.scrollWidth <= e.clientWidth + 1")
        link = resident.get_by_role("link", name="查看目前的心得審核狀態")
        link.click()
        expect(page.get_by_text(lesson["text"], exact=False).first).to_be_visible()
        api(url, "lessons/" + lesson["id"] + "/review", {"decision": "approve"})
        fresh = api(url, "explorations", {"resident_ids": roster, "minutes": 30, "time_first": True})
        again = agent(url, "connect", {"code": fresh["code"]})["key"]
        for i, rid in enumerate(roster):
            packet = agent(url, "life_next", {"resident_id": rid, "request_id": f"later-{i}"}, again)
            assert packet["discovery"]["instruction"] == ""
            assert (lesson["text"] in [x["text"] for x in packet["you"]["memory"]["items"]]) == (i == 0)
            agent(url, "life_yield", address(packet), again)
        browser.close()
        print("2 residents, 8 actions, independent reports, reviewed memory and clean new instructions passed")


if __name__ == "__main__":
    run()
