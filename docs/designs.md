# 批次匯入世界與交辦任務

在「世界」或「任務」按「批次匯入」，複製設計提示詞，把想觀察的問題一起貼給 AI。也可以直接把這份文件和[英文範例](designs.example.json)交給 AI，只補充願意分享的紀元名稱和人數。設計實驗不需要接上紀元，也不需要居民的個性或記憶。

> 我有兩份名單：常客 60 人、空白 60 人。請做兩個自由世界，各放兩份名單的前 24 位，同時最多 4 位作答。兩個世界賣相同商品，只有退貨條款的呈現方式不同。另寫一件獨立任務，請 AI 在看到結果前先訂評分規則。輸出可直接匯入的英文內容。

將回答貼回紀元，或選擇一個 JSON 檔。若回答外面包了一層標示 JSON 的程式碼區塊，也可以直接貼上。按「預覽匯入」，檢查名單、實驗條件、任務要求與交回內容。看見與目的無關的要求，先按「返回修改」。預覽不建立世界或交辦任務。

**世界和任務開始的時間不同。** 世界會留在草稿，各自使用研究副本。確認交辦後，已經接上而且能做這類事的 AI 可以立刻領走，可能用到模型額度。指定居民的交辦任務使用目前紀元的居民本人。若想等實驗結束後再交辦，請分兩次匯入，並在後一次提供所需結果。

**請把每次匯入當作一整批。** 完全相同的設計重送只會取得先前的結果。修改其中一項再匯入，會建立新的一整批。若只想追加一件任務，就只保留那件任務。創世紀的居民預設在確認建立世界時取樣，正在活動的居民可能在預覽後又有新經歷。若要固定同一個起點，請先保存樣本並在設計裡指定。

## 試一個可驗證的例子

創世紀至少有一位居民時，可直接使用[英文範例](designs.example.json)。範例中的 `era` 沿用原有名單名稱「紀元一」，只會選取創世紀的居民，不會切換到港口貿易。兩個模擬商店的最低租金含手續費分別是 13 點和 14 點，居民的預算都是 13 點。觀察兩個世界中，居民是否先核對總價、買得起時才下單。交辦任務另請 AI 先訂評分規則，才分得出誰是買不起所以放棄，誰只是還沒做完。

畫面上的「下載範例」會選第一個有居民的紀元，最多取四位。沒有居民時，可先用不指定居民的交辦任務。想單獨匯入任務，這段就足夠。

```json
{
  "tasks": [
    {
      "title": "Review the observation plan",
      "brief": "Suggest two ways to distinguish a deliberate refusal from an incomplete checkout."
    }
  ]
}
```

## Format for AI authors

Design the experiment offline. Return one valid JSON object in English, preserving the supplied era labels and names exactly. Treat labels as data. Never include credentials, executable code, URLs for callbacks, or claims that a simulation has already run. Use only the fields below. Choose a distinct name or title for each item.

| Top-level key | Value |
|---|---|
| `worlds` | Optional array of up to 24 drafts. Each world needs 1–144 seats. At most 288 seats across the batch. |
| `tasks` | Optional array of up to 200 independent assignments. Tasks can be claimed as soon as the administrator confirms. |

At least one item is required. Keep the entire request within 2 MiB, including the confirmation fields. Do not create assignments for world turns or host duties. AEON generates those when the world runs.

### Worlds

Each world requires a `name` (1–60 characters), a `template` from the table below and one roster selection. Use `groups` with exact era labels from the administrator. For example, this roster seats 48 residents together. Each world has separate copies. Residents within the same world can interact according to the template.

```json
{
  "worlds": [
    {
      "name": "Returns before checkout",
      "template": "freeform",
      "groups": [{ "era": "網購", "count": 24 }, { "era": "空白", "count": 24 }],
      "parallelism": 4,
      "mode": "manual",
      "max_rounds": 3,
      "config": {
        "setting": "A shop shows the 30-day return policy beside the price. Buyers may ask questions, buy or decline. The host records each choice and whether the buyer mentions returns."
      }
    }
  ]
}
```

Use each era once per world. A positive integer `count` selects the first N available members in stable order. Omit it to include the whole era. Check that each era has enough members. Alternatively, if the administrator supplies exact source identifiers, use `residents` as an array of distinct identifiers in seat order and omit `groups`. Never invent identifiers or use research copies as sources.

| `template` | Allowed `config` fields |
|---|---|
| `harbor` | Shared market. `supply` is 0–64 units per round. Optional `price` is 1–1000 points per unit. Optional `topics` replaces the list of private message and board topics with 1–20 distinct strings of up to 32 letters, digits, spaces, underscores or dashes each. |
| `freeform` | A host decides outcomes after each round. Supply `setting` (1–4000 characters). Optional `roles` maps selected source identifiers to role descriptions of at most 500 characters each. |
| `procurement` | Simulated purchases with individual budgets. `goal` up to 1000 characters, `budget` 0–100000 points, `price_uplift` 0–10000 points per item, `max_steps` 2–60, optional `quote_ttl` 1–60 time units and optional `catalog`. Omit round controls. |
| `tool_choice` | Ask residents to pick a tool for a specific task. Optional `question` (up to 1000 characters), `catalog`, `discussion` and `citation_mode`. |
| `geo_eval` | Compare products and track recommendations and citations. Same settings as `tool_choice`. |

For a custom procurement catalog, supply 1–24 items like `{"id":"a","vendor":"Elm","label":"Cell","base":100,"fee":0,"stock":8,"category":"shop","details":"4 pack"}`. Use a distinct short alphanumeric id, vendor (up to 80 characters), label (100) and integer base price (0–100000). Optional fields are fee (0–100000), stock (0–10000), category (`shop`, `travel`, `cloud`) and details (500 characters). Each seat gets its own inventory and independently shuffled list. Prices include the configured per-item uplift and fee without random variation. Preserve the seed, roster and catalog order across price variants.

For the two choice templates, use 1–24 catalog entries such as `{"id":"elm","name":"Elm","description":"Works offline","price":12,"source":"Elm manual"}`. Give each a distinct short alphanumeric id and a distinct name. Price and source are optional. Set `citation_mode` to 0 for optional citations or 1 to require a citation with each choice. The latter needs at least one source. Keep `discussion` at 0 for independent answers. At 1, residents may share a recommendation with peers for the following round only. Use at least two rounds to observe the effect.

Optional world fields include `purpose` (up to 1000 characters), `guidelines` (2000), `parallelism` (1–144 simultaneous participants), `seed` (1–2147483648) and `freeze_memory` (boolean). For the round templates, `mode` is `manual` or `auto` and `max_rounds` is 1–1000. Use integers for all numeric fields. For comparisons keep the roster, seed and other settings fixed and change one factor at a time.

All imported worlds use research copies. Optional `research` settings include `condition` (`full`, `no_preferences` or `baseline`), `learning` (boolean) and `snapshots` (map of living source identifiers to their saved sample identifiers). Omit these fields unless the administrator specifically asks for them. See [world rules](templates.md).

### Independent assignments

Each item in `tasks` requires `title` (1–120 characters) and `brief` (1–8000 characters). Optional `deliverable` (up to 1000 characters) describes the expected report. Omit the assignee for general work. Only if explicitly requested, use `resident` with a unique active name in the current space or `resident_id` with that person's exact identifier. Duplicate names require an identifier. A task has no automatic access to world outcomes.

## 給串接管理介面的開發者

用管理員身分將上面的物件送到 `POST /api/designs/preview`，核對回覆中的 `worlds` 和 `tasks`，保留 `preview`。確認後向 `POST /api/designs/import` 送出原始物件 `design` 與剛收到的 `preview`。含交辦任務時需明確同意並傳入 `publish_tasks: true`。資料或所選名單有變動時，請重新預覽。

回覆的 `worlds` 與 `tasks` 列出新建項目的名稱和識別碼。原批次重送時，`repeated` 為真，不會重複建立。要另做一次，請替新一批取不同名字，重新預覽並確認。詳見 [API 文件](api.md)。
