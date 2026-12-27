"""One throwaway district. The browser clipboard stays in memory, away from the desktop."""
import json
from urllib.request import Request

from playwright.sync_api import expect, sync_playwright
from life_server import DIRECT, api, server
from ui_browser import launch
from ui_life import address, OUT


def agent(url, op, body, key=None):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    request = Request(f"{url}/agent/v1/{op}", json.dumps(body).encode(), headers)
    with DIRECT.open(request, timeout=8) as response:
        return json.load(response)


def use_connection(url, code):
    key = agent(url, "connect", {"code": code})["key"]
    packet = agent(url, "life_next", {"request_id": "today", "max_steps": 4, "capabilities": ["offline", "search"]}, key)
    choices = [
        ({"action": "index", "query": "地圖"}, "想知道怎樣到車站。", "找書店附近的路線。"),
        ({"action": "compute", "title": "兩條路的距離差", "program": "add -600\nmax", "data": [600, 750]}, "比較距離。", "算出兩條路相差多遠。"),
        ({"action": "publish", "text": "兩條路長度相差 150 公尺。"}, "希望有人一起走。", "公開兩條路的差別。"),
    ]
    for i, (tool, reason, intent) in enumerate(choices):
        action = f"route-{i}"
        work = agent(url, "life_prepare", dict(**address(packet), action_id=action,
                                               kind="discover", tool=tool, reason=reason, intent=intent), key)
        packet = agent(url, "life_commit", dict(**address(work), action_id=action,
                                                result={"open_question": "走哪條路比較快？"}), key)
        assert packet["discovery"]["status"] == "ok"


def read_library(url, code):
    key = agent(url, "connect", {"code": code})["key"]
    packet = agent(url, "life_next", {"request_id": "reading", "max_steps": 1, "capabilities": ["offline"]}, key)
    book = next(book for book in packet["discovery"]["library"]["books"] if book["kind"] == "reading")
    action = "read-one-page"
    tool = {"action": "library", "book_id": book["id"], "page": 2}
    work = agent(url, "life_prepare", dict(**address(packet), action_id=action, kind="discover", tool=tool,
                                           reason="想核對版本。", intent="閱讀第二頁。"), key)
    result = agent(url, "life_commit", dict(**address(work), action_id=action, result={}), key)
    assert result["discovery"]["status"] == "ok" and result["discovery"]["page"] == 2
    return book["title"]


def replay_sources(page):
    """Renderer fixture only. No article or credential leaves the test browser."""
    proof = page.evaluate("""async () => {
        const { discoveryRecord } = await import('/js/pages/exploration-trace.mjs')
        const hit = {title:'測試條目',url:'https://zh.wikipedia.org/?curid=3',date:'2026-12-01',
                     summary:'<b>測試摘要</b>'}
        const draw = data => discoveryRecord({decision:{tool:{action:data.action}},result:{discovery:{...data,status:'ok'}}})
        const links = ['https://example.org/paper?q=1', 'javascript:alert(1)', 'http://example.org/',
                       'https://127.0.0.1/private', 'https://demo.internal/', 'https://name:password@example.org/']
        const search = draw({action:'search', results:[hit,...links.map(url => ({...hit,url}))]})
        const article = draw({...hit,url:links[0],action:'open',cache:true,text:'測試正文'})
        const library = draw({action:'library',book_id:'book-test',title:'地方志',page:2,pages:3,text:'圖書館節錄'})
        return {
            text: search.textContent, body: article.textContent,
            links: Array.from(search.querySelectorAll('a'), a=>a.href),
            articleLink: article.querySelector('a')?.href,
            library: library.textContent,
            inert: !search.querySelector('b'),
        }
    }""")
    assert proof["inert"] and "只看過摘要" in proof["text"] and "已讀取正文" in proof["body"]
    assert "測試正文" in proof["body"] and "取自快取" in proof["body"]
    assert "維基百科貢獻者" in proof["text"]
    assert proof["links"] == ["https://zh.wikipedia.org/?curid=3", "https://creativecommons.org/licenses/by-sa/4.0/",
                              "https://example.org/paper?q=1"]
    assert proof["articleLink"] == "https://example.org/paper?q=1"
    assert all(text in proof["library"] for text in ["圖書館閱讀", "地方志", "第 2 頁", "圖書館節錄"])


def brief_directions(page):
    proof = page.evaluate("""async () => {
        const { explorationBrief } = await import('/js/exploration-brief.mjs');
        const session = {search:true,web_limit:8,resident_ids:['one'],reading_hint:'私人閱讀題目'};
        const brief = search_scope => explorationBrief({...session,search_scope},null,location.origin);
        return { web:brief('web'), legacy:brief(), offline:explorationBrief({...session,search:false},null,location.origin) };
    }""")
    assert all(text in proof["web"] for text in ["外部檢索服務", "公開主題", "resource_id", "result_id", "discovery.reading_hint"])
    assert "私人閱讀題目" not in proof["web"]
    assert "維基百科" in proof["legacy"] and "外部檢索服務" not in proof["legacy"]
    assert "discovery.library.books" in proof["offline"] and "外部檢索服務" not in proof["offline"]


def resident_box(page, resident):
    return page.locator(f"input[name=resident_ids][value={resident!r}]")


def custom_instruction(page, resident):
    rows = page.locator(".explore-resident")
    row = rows.nth(resident) if isinstance(resident, int) else rows.filter(has=resident_box(page, resident))
    row.get_by_role("button", name="自訂指示", exact=False).click()
    return row.get_by_role("textbox")


def time_first(browser):
    with server() as url:
        for i in range(24):
            api(url, "residents", {"name": f"新居民 {i + 1}"})
        page = browser.new_page(viewport={"width": 1280, "height": 900}, color_scheme="dark")
        page.set_default_timeout(6000)
        page.add_init_script("navigator.clipboard.writeText = async text => { window.copied = text }")
        page.goto(f"{url}/#/overview")
        page.get_by_role("button", name="開始限時探索", exact=True).click()
        page.get_by_role("button", name="2 小時", exact=True).click()
        expect(page.locator("input[name=resident_ids]:checked")).to_have_count(24)
        expect(page.locator("input[name=grant]")).to_be_hidden()
        expect(page.locator("input[name=step_limit]")).to_be_hidden()
        page.locator("dialog").screenshot(path=OUT / "time-first.png", animations="disabled")
        page.set_viewport_size({"width": 360, "height": 740})
        page.get_by_text("選居民與自訂指示", exact=True).click()
        assert page.locator("dialog .pick").evaluate("list => list.clientHeight <= innerHeight * .3")
        count = page.locator("dialog .life-picks [role=status]")
        expect(count).to_have_text("已選 24 / 24 位")
        expect(page.locator("dialog .pick")).not_to_contain_text("還有 0 步")
        expect(page.get_by_role("button", name="全選", exact=True)).to_be_visible()
        page.get_by_role("button", name="清除", exact=True).click()
        expect(count).to_have_text("已選 0 / 24 位")
        boxes = page.locator("input[name=resident_ids]")
        for i in range(3):
            boxes.nth(i).check()
        personal = boxes.first.input_value()
        instruction = custom_instruction(page, 0)
        expect(instruction).to_have_attribute("maxlength", "1000")
        expect(instruction).to_be_focused()
        instruction.fill("從他自己的興趣出發，查證兩種說法。")
        expect(custom_instruction(page, 1)).to_have_value("")
        custom_instruction(page, 2).fill("這位被取消，指示不隨表單送出。")
        boxes.nth(2).uncheck()
        expect(page.locator("input[name=resident_ids]:checked")).to_have_count(2)
        expect(count).to_have_text("已選 2 / 24 位")
        instruction = custom_instruction(page, personal)
        assert page.locator("dialog .pick").evaluate("list => list.scrollWidth <= list.clientWidth + 1")
        assert instruction.evaluate("field => field.getBoundingClientRect().bottom <= field.closest('.pick').getBoundingClientRect().bottom")
        page.locator("dialog").screenshot(path=OUT / "explore-instructions-mobile.png", animations="disabled")
        with page.expect_response(lambda r: r.url.endswith("/api/explorations") and r.request.method == "POST") as resp:
            page.locator("dialog button[type=submit]").click()
        posted = resp.value.request.post_data_json
        assert posted["instructions"] == {personal: "從他自己的興趣出發，查證兩種說法。"} and "reading_hint" not in posted
        made = resp.value.json()
        s = made["session"]
        assert s["instructions"] == posted["instructions"] and len(s["resident_ids"]) == 2
        assert s["time_first"] and s["minutes"] == 120 and s["web_limit"] == 0
        assert s["funded"] == s["step_limit"] == 1000 and not s["started_at"]
        read_library(url, made["code"])
        active = api(url, "explorations")["sessions"][0]
        assert active["status"] == "active" and active["steps_used"] == 1
        api(url, f"explorations/{s['id']}/stop", {})
        page.close()


def run():
    OUT.mkdir(exist_ok=True, parents=True)
    with server() as url, sync_playwright() as pl:
        browser = launch(pl)
        time_first(browser)
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        details = []
        page.on("request", lambda r: details.append(r.url) if r.method == "GET" and "/api/explorations/" in r.url else None)
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.add_init_script("navigator.clipboard.writeText = async text => { window.copied = text }")
        page.set_default_timeout(6000)

        def click(name):
            page.get_by_role("button", name=name, exact=True).click()

        def fits():
            assert page.evaluate("""() => [...document.querySelectorAll('html, .sheet, dialog[open] .overlay-body, .overlay-foot')]
                .every(node => node.scrollWidth <= node.clientWidth + 1)""")

        for i in range(24):
            api(url, "residents", {"name": f"居民 {i + 1}"})
        page.goto(f"{url}/#/overview")
        click("開始限時探索")
        expect(page.locator("input[name=resident_ids]:checked")).to_have_count(24)
        submit = page.locator("dialog button[type=submit]")
        expect(submit).to_be_enabled()
        expect(page.locator("input[name=grant]")).to_be_hidden()
        expect(page.locator("input[name=step_limit]")).to_be_hidden()
        fits()
        page.screenshot(path=OUT / "explore-24.png", animations="disabled")
        residents_picker = page.get_by_text("選居民與自訂指示", exact=True)
        residents_picker.click()
        personal = page.locator("input[name=resident_ids]").first.input_value()
        direction = custom_instruction(page, 0)
        expect(direction).to_have_value("")
        direction_text = "博弈論、《理想國》，也找找不同看法"
        direction.fill(direction_text)
        residents_picker.click()
        page.get_by_text("進階設定", exact=True).click()
        page.locator("input[name=grant]").fill("0")
        expect(submit).to_be_disabled()
        page.locator("input[name=grant]").fill("3")
        expect(page.get_by_text("最多 72 步", exact=False)).to_be_visible()
        scope = page.locator("[name=search_scope]")
        expect(scope).to_be_hidden()
        for name in ["search", "social", "compute"]:
            box = page.locator(f"dialog input[name={name}]")
            expect(box).not_to_be_checked()
            box.check()
        expect(scope).to_have_value("web")
        expect(page.get_by_text("外部檢索服務", exact=False).first).to_be_visible()
        scope.select_option("wiki")
        expect(submit).to_be_disabled()
        page.locator("input[name=web_limit]").fill("6")
        expect(submit).to_be_enabled()
        page.locator("form .explore-abilities").scroll_into_view_if_needed()
        page.screenshot(path=OUT / "explore-options.png", animations="disabled")
        with page.expect_response(lambda r: r.url.endswith("/api/explorations") and r.request.method == "POST") as resp:
            click("建立本次連線並複製提示詞")
        made = resp.value.json()
        assert all(made["session"][name] for name in ["search", "social", "compute"])
        assert made["session"]["search_scope"] == "wiki" and made["session"]["instructions"] == {personal: direction_text}
        assert made["session"]["minutes"] == 240 and not made["session"]["started_at"]
        page.get_by_text("等待雲端接入", exact=True).first.wait_for()
        assert page.evaluate("code => window.copied.includes(code) && !JSON.stringify(localStorage).includes(code)", made["code"])
        assert page.evaluate("text => window.copied.includes('discovery.instruction') && !window.copied.includes(text)", direction_text)
        click("重新拿代碼")
        with page.expect_response(lambda r: r.url.endswith("/renew")) as renewed:
            click("確認更換")
        replacement = renewed.value.json()
        assert replacement["session"]["id"] == made["session"]["id"] and replacement["code"] != made["code"]
        page.wait_for_function("code => window.copied.includes(code)", arg=replacement["code"])
        use_connection(url, replacement["code"])
        page.get_by_text("探索中", exact=True).first.wait_for(timeout=12000)
        assert not details
        click("查看目前進展")
        page.get_by_text("目前進展", exact=True).first.wait_for()
        assert len(details) == 1
        click("複製接入說明")
        active = api(url, "explorations")["sessions"][0]
        assert page.evaluate("code => !window.copied.includes(code)", replacement["code"])
        assert page.evaluate("end => window.copied.includes(end)", active["ends_at"])
        assert page.evaluate("code => !document.body.innerText.includes(code)", replacement["code"])
        click("提前收尾")
        page.get_by_text("收尾中", exact=True).first.wait_for()
        click("立即停止")
        click("確認停止")
        page.get_by_text("探索已結束", exact=True).first.wait_for()
        page.set_viewport_size({"width": 360, "height": 760})
        page.goto(f"{url}/#/residents")
        click("探索紀錄")
        page.get_by_text("探索已結束", exact=True).first.wait_for()
        for tool in ["compute", "offline", "social"]:
            expect(page.locator(f"tr[data-ability={tool}] td")).to_have_text(["是", "是", "1 次"])
        expect(page.locator("tr[data-ability=search] td")).to_have_text(["是", "否", "0 次"])
        expect(page.locator("tr[data-ability=fixed] td")).to_have_text(["否", "否", "0 次"])
        page.screenshot(path=OUT / "explore-summary-mobile.png", animations="disabled")
        page.locator("dialog summary").filter(has_text="已參與").first.click()
        expect(page.get_by_text("走哪條路比較快？", exact=False).first).to_be_visible()
        fits()
        expect(page.get_by_text("地圖與路線", exact=True).first).to_be_visible()
        expect(page.get_by_text("兩條路的距離差", exact=True).first).to_be_visible()
        page.locator(".explore-source").first.scroll_into_view_if_needed()
        page.screenshot(path=OUT / "explore-report-mobile.png", animations="disabled")
        click("關閉")
        click("開始限時探索")
        residents_picker.click()
        expect(custom_instruction(page, personal)).to_have_value("")
        click("取消")
        click("探索紀錄")
        click("接續這批居民")
        expect(page.locator("input[name=resident_ids]:checked")).to_have_count(24)
        expect(page.locator("input[name=grant]")).to_have_value("")
        residents_picker.click()
        direction = custom_instruction(page, personal)
        expect(direction).to_have_value(direction_text)
        direction.clear()
        residents_picker.click()
        click("30 分鐘")
        fits()
        page.screenshot(path=OUT / "explore-next-mobile.png", animations="disabled")
        assert len(api(url, "explorations")["sessions"]) == 1
        residents_picker.click()
        click("清除")
        resident_box(page, personal).check()
        fits()
        residents_picker.click()
        click("自訂")
        page.locator("input[name=minutes]").fill("15")
        page.get_by_text("進階設定", exact=True).click()
        for name in ["search", "social", "compute"]:
            expect(page.locator(f"input[name={name}]")).not_to_be_checked()
        expect(scope).to_be_disabled()
        page.locator("input[name=search]").check()
        expect(scope).to_have_value("wiki")
        page.locator("input[name=search]").uncheck()
        page.locator("input[name=step_limit]").fill("5")
        fits()
        expect(page.get_by_text("最多 5 步", exact=False)).to_be_visible()
        with page.expect_request(lambda r: r.url.endswith("/api/explorations") and r.method == "POST") as posted:
            click("建立本次連線並複製提示詞")
        assert "search_scope" not in posted.value.post_data_json and not posted.value.post_data_json.get("instructions")
        page.get_by_text("等待雲端接入", exact=True).first.wait_for()
        click("立即停止")
        click("確認停止")
        page.get_by_text("未啟動", exact=False).first.wait_for()
        newest, old = api(url, "explorations")["sessions"]
        assert newest["time_first"] and newest["funded"] == 5
        assert len(newest["resident_ids"]) == 1 and newest["minutes"] == 15 and newest["step_limit"] == 5
        page.goto(f"{url}/?space=daily#/overview?exploration={old['id']}")
        page.get_by_text("探索已結束", exact=True).first.wait_for()
        expect(page.get_by_text("走哪條路比較快？", exact=False).first).to_be_visible()
        page.locator("dialog summary").filter(has_text="已參與").first.click()
        page.get_by_role("link", name="看第 2 步的作品紀錄").click()
        expect(page.locator(".life-step")).to_contain_text("隔離運算")
        click("為什麼這樣選")
        expect(page.get_by_role("dialog")).to_contain_text("兩條路的距離差")
        expect(page.get_by_text("150", exact=True)).to_be_visible()
        fits()
        page.screenshot(path=OUT / "explore-work-mobile.png", animations="disabled")
        page.goto(f"{url}/#/residents")
        click("探索紀錄")
        page.locator("[name=session]").select_option(old["id"])
        expect(page.get_by_text("走哪條路比較快？", exact=False).first).to_be_visible()
        click("關閉")
        click("開始限時探索")
        expect(page.locator("input[name=resident_ids]:checked")).to_have_count(1)
        expect(page.locator("input[name=minutes]")).to_have_value("15")
        expect(page.locator("input[name=grant]")).to_have_value("")
        replay_sources(page)
        brief_directions(page)
        page.get_by_text("進階設定", exact=True).click()
        page.locator("input[name=search]").check()
        expect(scope).to_have_value("web")
        fits()
        page.locator("input[name=step_limit]").fill("1")
        page.locator("input[name=web_limit]").fill("2")
        with page.expect_response(lambda r: r.url.endswith("/api/explorations") and r.request.method == "POST") as resp:
            click("建立本次連線並複製提示詞")
        web = resp.value.json()
        assert web["session"]["search_scope"] == "web"
        page.get_by_text("等待雲端接入", exact=True).first.wait_for()
        expect(page.locator("tr[data-ability=search] th")).to_contain_text("公開網頁")
        title = read_library(url, web["code"])
        page.get_by_text("探索已結束", exact=True).first.wait_for(timeout=12000)
        page.locator("dialog summary").filter(has_text="已參與").first.click()
        expect(page.locator(".explore-source").filter(has_text=title)).to_contain_text("第 2 頁，共 3 頁")
        assert api(url, "explorations")["sessions"][0]["web_used"] == 0
        space = api(url, "spaces", {"name": "研究"})["space"]["id"]
        for path in ["overview", "residents"]:
            page.goto(f"{url}/?space={space}#/{path}")
            page.locator(".page-head").wait_for()
            for name in ["開始限時探索", "探索紀錄"]:
                expect(page.get_by_role("button", name=name)).to_have_count(0)
        assert not errors, errors
        browser.close()
        print("24 residents, private instructions, two-person selection, resume, timed exploration, reports, 360px and research isolation passed")


if __name__ == "__main__":
    run()
