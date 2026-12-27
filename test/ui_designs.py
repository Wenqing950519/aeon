"""AI design handoff, review, edit and commit on a disposable local server."""
import json

from playwright.sync_api import expect, sync_playwright

from ui_browser import launch
from ui_life import OUT, OVERFLOW, api, server, shot


def run():
    OUT.mkdir(exist_ok=True, parents=True)
    with server() as url, sync_playwright() as pl:
        api(url, "eras/living/import", {"version": 1, "profiles": [{"name": "Emi"}, {"name": "Ruth"}]})
        api(url, "eras", {"name": "購物研究", "kind": "blank", "initial": {"count": 2}})
        group = {"era": "紀元一", "count": 2}
        worlds = [
            {"name": "週末市集", "template": "harbor", "config": {"supply": 2}, "parallelism": 2,
             "groups": [group, {"era": "購物研究", "count": 2}]},
            {"name": "雲端採購", "template": "procurement", "groups": [group]},
        ]
        tasks = [{"title": "Price comparison", "brief": "Compare total costs including all fees.", "resident": "Emi"},
                 {"title": "Audit assumptions", "brief": "List missing facts.", "deliverable": "A checklist"}]
        browser = launch(pl)
        page = browser.new_page(viewport={"width": 1280, "height": 860})
        page.set_default_timeout(8000)
        page.add_init_script("Object.defineProperty(navigator, 'clipboard', {value: {writeText: t => window.copied = t}})")
        errors, sent = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda req: sent.append(req.post_data_json) if req.url.endswith("/designs/import") else None)
        dialog = page.get_by_role("dialog")
        source = dialog.locator("textarea")
        issue = dialog.get_by_role("alert")

        def button(name):
            return page.get_by_role("button", name=name, exact=True)

        def paste(data):
            source.fill("```json\n" + json.dumps(data, ensure_ascii=False) + "\n```")
            button("預覽匯入").click()

        page.goto(url + "/#/worlds")
        button("批次匯入").click()
        shot(page, "design-generation")
        button("複製設計提示詞").click()
        assert "worlds" in page.evaluate("window.copied") and "tasks" in page.evaluate("window.copied")
        with page.expect_download() as file:
            button("下載範例").click()
        assert json.loads(file.value.path().read_text(encoding="utf-8"))
        source.fill("{")
        button("預覽匯入").click()
        expect(issue).not_to_be_empty()
        paste({"worlds": worlds, "tasks": [{"title": "missing brief"}]})
        expect(issue).to_contain_text("任務")
        paste({"worlds": worlds, "tasks": [{"title": "Check", "brief": "<img src=test>"}]})
        expect(dialog).to_contain_text("<img src=test>")
        assert not dialog.locator("img").count()
        button("返回修改").click()
        assert "<img src=test>" in source.input_value()
        paste({"worlds": worlds, "tasks": tasks})
        expect(dialog).to_contain_text("購物研究")
        expect(dialog).to_contain_text("Emi")
        expect(dialog).to_contain_text("A checklist")
        assert not sent and not api(url, "worlds")["worlds"] and not api(url, "tasks")["tasks"]
        expect(button("確認匯入並交辦")).to_be_disabled()
        shot(page, "design-preview")
        page.set_viewport_size({"width": 360, "height": 800})
        shot(page, "design-mobile")
        dialog.get_by_role("switch").click()
        button("確認匯入並交辦").click()
        button("查看任務").click()
        page.locator(".task-queue").wait_for()
        shot(page, "design-task-list")
        assert len(sent) == 1 and sent[0]["publish_tasks"] is True
        stored = api(url, "worlds")["worlds"]
        assert len(stored) == len(worlds) and all(item["status"] == "draft" for item in stored)
        assert len(api(url, "tasks")["tasks"]) == len(tasks)
        button("批次匯入").click()
        paste({"worlds": worlds, "tasks": tasks})
        expect(dialog).to_contain_text("這批設計已匯入")
        assert not button("確認匯入並交辦").count()
        button("返回修改").click()
        data = {"worlds": [{"name": "工具接入", "template": "freeform",
                            "config": {"setting": "Work together to select a tool."}, "groups": [group]}]}
        dialog.locator("input[type=file]").set_input_files({"name": "world.json", "mimeType": "application/json",
                                                            "buffer": json.dumps(data, ensure_ascii=False).encode()})
        expect(source).not_to_be_empty()
        shot(page, "design-file")
        button("預覽匯入").click()
        expect(dialog).to_contain_text("Work together to select a tool.")
        button("確認匯入").click()
        button("查看世界").click()
        page.locator(".worlds-table").wait_for()
        shot(page, "design-world-list")
        assert page.locator(".worlds-table .world-name").first.evaluate("e => e.clientWidth >= 148")
        assert len(sent) == 2 and len(api(url, "worlds")["worlds"]) == 3
        button("批次匯入").click()
        paste({"tasks": [{"title": "Independent task", "brief": "Draft an experiment."}]})
        expect(button("確認匯入並交辦")).to_be_disabled()
        dialog.get_by_role("switch").click()
        button("返回修改").click()
        button("預覽匯入").click()
        expect(dialog.get_by_role("switch")).not_to_be_checked()
        expect(button("確認匯入並交辦")).to_be_disabled()
        dialog.get_by_role("switch").click()
        button("確認匯入並交辦").click()
        button("查看任務").click()
        page.locator(".task-row").filter(has_text="Independent task").first.wait_for()
        assert len(sent) == 3 and len(api(url, "tasks")["tasks"]) == 3
        assert not OVERFLOW, OVERFLOW
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    run()
    print("Mixed designs, file, prompt, invalid input, preview, edit, task consent, desktop and 360px passed")
