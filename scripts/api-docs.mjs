// Writes docs/api.md: npm run docs:api
// Every example is a real answer from an in-memory AEON with a fixed clock and fixed IDs, so the
// file only changes when the API does. Edit the texts here, not in docs/api.md.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ADMIN_ROUTES } from '../src/http/admin.mjs';
import { AGENT_ROUTES } from '../src/http/agent.mjs';
import { openStore } from '../test/engine.mjs';
import { ORIGIN, exportFile, openBase } from '../test/helpers.mjs';
import { identify } from '../test/life-helpers.mjs';
import { PASSWORD, SECRETS, openPublicBase } from '../test/public-helpers.mjs';
import { openCopies } from './copies.mjs';
import { hideSecrets } from './review/secrets.mjs';

const INTRO = `# AEON｜紀元 API

這份文件由 \`npm run docs:api\` 產生，範例都是程式實際的回應。說明文字寫在 \`scripts/api-docs.mjs\`，請改那裡再重新產生，不要直接改這份檔案。

範例中較長的清單只留第一項並以 \`"… 另有 n 項"\` 標示，長文字以 \`…\` 結尾。密碼、設定碼和鑰匙均已隱去。

## 共通規則

- 兩套介面都用 JSON，欄位名稱用 snake_case。時間是 UTC 的 ISO 8601 字串。
- 用 \`X-Aeon-Space\` 指定紀元的 id。日常為 \`daily\`。搬移過舊資料的站台寫入時必須指定紀元，避免舊頁面送錯地方。登入、密碼及紀元管理共用，其他資料、連線、暫停、備份和還原都只在所選紀元生效。AI 的鑰匙或一次性代碼決定它所能服務的紀元。
- 管理員 API 在 \`/api/\`。除了 GET 以外，都要帶同源的 \`Origin\` 和標頭 \`X-Aeon: 1\`；帶 \`Authorization\` 的請求一律拒絕。沒有內文時可以不送。
- 在自己的電腦上使用不需要登入。放在公開網址時，管理員 API 都要先登入，沒登入會回 401 和 \`sign_in_needed\`，登入之後有人登出或換了密碼則是 \`signed_out\`；只有 \`GET /api/admin/session\`、\`POST /api/admin/setup\`、\`POST /api/admin/login\` 例外。登入狀態放在瀏覽器的 \`__Host-aeon_admin\` cookie，有效 7 天（在自己的電腦上用 http 試登入時，名稱是 \`aeon_admin\`）。
- 公開網址只接受 https。用 http 打開頁面會轉到 https；用 http 呼叫 \`/api/\`、\`/agent/\`、\`/mcp\`、\`/kit/\` 會回 403 和 \`https_needed\`，不會轉址。
- 放在公開網址時，密碼或設定碼輸入錯誤，同一個來源 15 分鐘內最多 5 次、同一段 IPv6 網路（/48）20 次、全部來源合計 300 次，之後回 429 和 \`too_many_tries\`。AI 端沒有帶有效鑰匙的請求，不論回應是什麼，同一個來源每分鐘最多 30 次，之後回 429 和 \`rate_limited\`。
- 管理員 API 的 GET 回應帶 \`ETag\`（匯出和備份清單除外）。下次把它放進 \`If-None-Match\` 再問，內容沒變就回 304，沒有內文。
- 管理員 API 的錯誤是 \`{ "error": { "code", "message" } }\`，\`message\` 是可以直接顯示的中文。
- AI 端 API 在 \`/agent/v1/\`，帶 \`Authorization: Bearer 鑰匙\`。每個回應都有 \`next_steps\`；錯誤是 \`{ "error": { "code", "message", "fix" }, "next_steps" }\`，全部是英文。
- 任何 AI 端 POST 都可以帶 \`client\` 和 \`model\` 兩個自報的字串。沒帶就記成 null，畫面上顯示「未知」。
- 一般請求上限 1 MiB，紀元名單匯入上限 2 MiB。備份先看 \`GET /api/aeon/copies\` 回傳的位元組數。\`largest_whole\` 是整份送出的上限，適用於 \`/api/verify\`、\`/api/aeon/try\`、\`/api/aeon/import\` 及 \`/api/aeon/restore/whole\`。\`largest_file\` 是分段還原的上限。
- 程式內部用 \`seat\`（\`s01\`、\`s02\`…）代表居民在某個世界裡的位置。管理員 API 裡，凡是出現這種代號的地方都查得到名字：每個世界、任務與活動紀錄回應都附 \`people\`（代號對居民），\`GET /api/activity\` 和 \`GET /api/lab\` 的每一筆紀錄各附自己提到的人。給 AI 的 \`view\` 也附 \`people\` 清單。
- 會越來越長的清單都是一次一頁：\`limit\` 是一頁幾筆（預設 50，最多 200），\`from\` 是從第幾筆開始，超過最後一頁時回最後一頁，\`total\` 是符合條件的全部筆數。旁邊的統計算的是全部資料，不是只算這一頁。

## 固定值

| 欄位 | 可能的值 |
|---|---|
| \`world.status\` | \`draft\` 還沒開始、\`running\` 進行中、\`paused\` 暫停、\`limit_reached\` 回合數用完、\`finished\` 已結束 |
| \`world.round_status\` | \`collecting\` 等大家交、\`ready\` 都交了等結算（手動）、\`hosting\` 等主持人、\`idle\` 兩回合之間 |
| \`world.mode\` | \`auto\` 交齊就結算並開下一回合、\`manual\` 由管理員按 |
| \`world.template_mode\` | \`rounds\` 回合制、\`episode\` 每位居民各自一步一步做（沒有開回合，結算只能用強制） |
| \`people[].round_status\` | \`waiting\` 等人領、\`working\` 處理中、\`submitted\` 已交、\`skipped\` 被略過、\`resting\` 這回合不用行動、\`cancelled\` 已取消 |
| \`task.kind\` | \`turn\` 回合任務、\`host\` 主持任務、\`assignment\` 交辦任務 |
| \`task.status\` | \`open\`、\`claimed\`、\`done\`、\`skipped\`、\`cancelled\` |
| \`task.review\` | 任務帶回整理好的記憶時：\`pending\` 等管理員看過、\`used\` 已採用、\`dropped\` 沒有採用。其他任務是 null |
| \`via\` | \`ai\` 連線的 AI、\`paste\` 用聊天 AI 貼一次、\`script\` 示範代打（不是 AI）、\`admin\` 管理員 |
| \`alert.severity\` | \`info\` 提醒、\`warn\` 注意、\`critical\` 嚴重 |
| \`alert.rule\` | \`GET /api/rules\` 列出的規則，加上 \`ai_report\`（AI 回報）、\`host_flag\`（主持人提醒）、\`text_cut\`（內容太長，後面的部分沒有檢查）、\`copy_failed\`（自動備份沒有存成）與 \`data_damaged\`（資料檔可能損壞），這五項不能關閉 |
| \`key.scope.type\` | 這條連線能做什麼：\`all\` 所有世界與交辦的任務、\`world\` 某個世界（含主持任務）、\`resident\` 某位居民的任務、\`host\` 主持任務、\`assignment\` 交辦任務、\`life\` 居民在河岸街區的活動、\`life_web\` 同上，另可讀指定的公開網頁。研究副本的任務只有 \`world\` 指定那個世界的連線領得到 |
| \`life.status\` | \`closed\` 還沒開始活動、\`ready\` 等 AI 來、\`busy\` AI 進行中、\`unconfirmed\` 上一步待確認、\`resting\` 休息中、\`paused\` 暫停中、\`budget_end\` 步數用完 |
| \`key.status\` | \`waiting\` 還沒有 AI 接上、\`late\` 還沒接上，代碼就過期了、\`active\` 接上了、\`spent\` 可以做的選擇用完了、\`expired\` 到期了、\`revoked\` 收回了 |
| \`event.who\` | 誰做的：\`paste\` 用聊天 AI 貼一次、\`ai\` 連線的 AI、\`admin\` 管理員、\`script\` 示範代打、\`system\` 紀元自動 |
| \`event.group\` | \`decisions\` 居民的決定、\`worlds\` 世界進度、\`learning\` 心得與記憶、\`tasks\` 任務、\`alerts\` 警示、\`aeon\` 居民、連線與設定 |
| \`attention.items[].kind\` | \`alert\`、\`pending_lesson\`、\`memory_full\`、\`memory_tidy\`（整理好的記憶等管理員看過，另附 \`task_id\`、\`resident_id\`、\`resident_name\`；用 \`POST /api/tasks/:id/review\` 決定採用或不採用後就會消失）、\`comparison_draft\`（一組比較裡還沒開始的世界合成一項，\`target_id\` 是本人）、\`world_draft\`、\`world_paused\`、\`world_limit\`、\`world_ready\`、\`world_host\`、\`world_idle\` |

### 活動紀錄的種類

居民的活動會留下 \`life_configured\` 改了活動設定、\`life_taken\` 有 AI 來了、\`life_prepared\` 做了選擇、\`life_rechecked\` 重新確認上一步、\`life_committed\` 這一步完成、\`life_yielded\` AI 離開。\`research_sampled\` 是保存了樣本。這些都在紀元的活動紀錄裡；研究副本在世界裡做的事則在那個世界的活動紀錄裡。

世界的活動紀錄（\`GET /api/worlds/:id/events\`，所有世界合在一起看用 \`GET /api/activity\`）：

| kind | 意思 | data 重點 |
|---|---|---|
| \`world_created\` | 建立世界 | settings、limits、seats |
| \`world_started\`、\`world_finished\` | 開始、結束 | reason：\`complete\` 全部做完、\`admin\` 管理員結束 |
| \`world_paused\`、\`world_resumed\` | 暫停、恢復 | reason；limits |
| \`world_rounds_changed\`、\`world_parallelism_changed\` | 改了回合數、同時最多幾位 | max_rounds；parallelism |
| \`round_opened\` | 開新回合 | awake；woken：\`sleep\` 跳到最近的提醒、\`idle\` 叫醒所有人 |
| \`decision\` | 一位居民的決定 | resident_id、action、via、client、model、memory_version；forced 表示被略過；together 表示一份貼上的回答一次替幾位居民決定 |
| \`step\` | 採購任務的一步 | 同上，另有 step、observation、done；ahead 表示和前一步寫在同一份回答裡，寫的時候還不知道前一步的結果 |
| \`action_refused\` | 動作被退回 | reason（給 AI 的英文）、reason_zh |
| \`host_needed\`、\`ruling\` | 等主持人、主持人的決定 | ruling、via、same_key_as_residents；host_needed 的 forced 列出被略過的座位 |
| \`market_cleared\` | 港口市集這回合的成交 | supply、demand、filled、priority |
| \`round_settled\` | 回合結算 | results（每位居民的結果）、forced |
| \`limit_reached\` | 回合數用完 | max_rounds |
| \`lease_expired\` | 任務逾時，回到佇列 | title、expiries |
| \`alert_raised\`、\`alert_acked\` | 警示出現、確認 | rule、severity、summary |
| \`script_called\` | 管理員請示範代打跑一回合 | |

紀元的活動紀錄（\`GET /api/aeon/events\`）：\`resident_created\`、\`resident_changed\`、\`resident_retired\`、\`memory_edit\`（採用整理好的記憶時另有 \`task_id\`）、\`memory_restore\`、\`memory_reset\`、\`memory_declined\`（不採用整理好的記憶）、\`lesson_proposed\`、\`lesson_approved\`、\`lesson_rejected\`、\`assignment_created\`、\`assignment_reported\`、\`assignment_cancelled\`、\`key_created\`、\`key_connected\`（用一次性代碼接上）、\`key_renewed\`（重新拿代碼）、\`key_revoked\`、\`settings_changed\`、\`rules_changed\`、\`aeon_paused\`、\`aeon_resumed\`、\`demo_seeded\`、\`demo_cleared\`、\`backup_imported\`、\`copy_restored\`（放回自動存的備份，另有 \`made_at\` 和 \`keys_closed\`），放在公開網址時另有 \`admin_set_up\` 第一次設定、\`admin_signed_in\` 登入、\`admin_signed_out\` 登出、\`admin_password_changed\` 換密碼（data 只有 \`address\`，來源位址的前兩段）和 \`admin_tries_blocked\` 錯誤次數用完（另有 \`everyone\`，true 表示所有來源都先擋下），以及沒有對應世界的 \`lease_expired\`、\`alert_raised\`、\`alert_acked\`。
`;

const WORLD_ANSWER = '回應和 `GET /api/worlds/:id` 相同，另加 `world_id`。';

const NOTES = {
  'GET /api/admin/session': '要顯示哪個畫面。不用登入就能讀。`mode` 是 `local`（自己的電腦，永遠算已登入）或 `public`（公開網址）。`setup_needed` 是 true 時顯示第一次設定，否則 `signed_in` 是 false 時顯示登入。',
  'POST /api/admin/setup': '第一次設定，只有公開網址有。`code` 是部署時產生的設定碼，`password` 是 12 到 200 個字。成功後直接登入。拒絕的 `code`：`password_length`（422）、`wrong_code`（403）、`too_many_tries`（429）；已經設定過一律回 `setup_done`（409）。',
  'POST /api/admin/login': '登入，只有公開網址有。拒絕的 `code`：`wrong_password`（403）、`too_many_tries`（429）、還沒設定時是 `setup_needed`（409）。',
  'POST /api/admin/logout': '登出，只有公開網址有。所有裝置都會一起登出。',
  'POST /api/admin/password': '換密碼，只有公開網址有。`current` 是目前的密碼，`next` 是新密碼。其他裝置會登出，這個瀏覽器保持登入。拒絕的 `code`：`password_length`（422）、`wrong_password`（403）、`too_many_tries`（429）。',

  'GET /api/overview': '每一頁旁邊都要顯示的數字，所以很短。`needs_you` 是有幾件事等管理員處理，內容在 `GET /api/home`。`has_demo` 表示有示範資料。',
  'GET /api/home': '首頁需要的資料。`begun` 表示已經有過自己的第一次：居民選過一件事、開過一個世界，或交辦的事有了結果，示範資料不算。`connected` 表示有 AI 用連線來過。`residents` 是在籍居民的人數、各狀態的人數，以及最近有動靜的 6 位，格式同 `GET /api/life` 的居民。`attention.items` 是等管理員處理的事，最多 50 項，已照嚴重程度排好，每項有可以直接顯示的 `text` 和要跳去的 `target_type`、`target_id`，`attention.total` 是全部有幾項。`recent` 是最近的活動，不含居民自己的每一步，格式同 `GET /api/activity`。',
  'GET /api/lab': '實驗室需要的資料。`counts` 是各狀態的數量，待處理警示依嚴重程度分。`worlds` 最多 30 個，正在進行的在前、最近結束的在後，格式同 `GET /api/worlds`。`residents` 是完成任務最多的 20 位在籍居民。`comparisons` 是所有居民最近的 6 次比較，每次有三組，`memories` 是那一組帶著幾條記憶。`recent` 是最近 20 筆活動，格式同 `GET /api/activity`。',
  'GET /api/activity': '所有世界與紀元的活動紀錄，新的在前。可用 `world`（世界 id，或 `aeon` 只看紀元）、`who`（見上面的 `event.who`，另有 `stepped-in` 只看管理員介入的）、`group`、`key`（只看經由這個連線做的）、`resident`（只看和這位居民有關的，包含他在各個世界裡做的）、`since` 與 `until`（最早與最晚的時間）篩選。紀錄會一直增加，所以沒有 `total`，只有 `has_more`；翻到較舊的頁時帶上第一頁回的 `until`，內容就不會因為新紀錄進來而位移。`stepped_in` 表示管理員改變了事情的走向。`people` 只列這一頁提到的人。`share` 是最近 1,000 筆各由誰造成。',
  'GET /api/spaces': '列出所有紀元及目前選擇。封存後必須先恢復才能操作。',
  'POST /api/spaces': '用 name 建立獨立的研究紀元。名稱不重複，最多 40 個字。',
  'PATCH /api/spaces/:id': '用 name 更名，或以 archived 封存與恢復。創世紀固定保留。',
  'GET /api/library': '只在創世紀提供。列出在架讀本、學習入口及每位居民的閱讀進度，不含讀本正文。',
  'GET /api/library/:id': '管理者預覽讀本。以 `?page=2` 選頁，預設第一頁。預覽不會改變居民書籤。',
  'POST /api/library': '新增讀本或學習入口。有 `text` 時是讀本，最多 32,000 字。沒有正文時必須提供公開的 `source` 網址，`query` 是可選的搜尋提示。',
  'POST /api/library/:id/archive': '下架自訂項目。保留已讀紀錄與書籤，不再提供閱讀。',
  'GET /api/explorations': '創世紀最近五十場限時活動。時間一律以伺服器為準，過期時補結算。',
  'POST /api/explorations': '選居民及分鐘數。`time_first: true` 時共用本場步數，不動用日常餘額，`step_limit` 預設 1,000，不能同時填 `grant`。舊連線建立方式預設總計 100 步，加給為零。可另設同時人數及網路次數。`search`、`social`、`compute` 均預設關閉。開放公開搜尋時 `web_limit` 必須大於零，與指定頁、開啟正文共用。`search_scope` 省略時只查維基百科（`wiki`），`web` 允許跨網站搜尋。`instructions` 可以用居民編號對應本場指示，每位最多 1,000 字，空白自主。不可同時填舊版 `reading_hint`。完整指示只在管理員建立及場次詳情回傳，居民領取後由 `discovery.instruction` 取得本人的指示。首次成功領取才計時。代碼僅回傳一次。',
  'GET /api/explorations/:id': '本場狀態與管理員專用報告。已確認、待核對與未驗證分開呈現。',
  'POST /api/explorations/:id/renew': '換接入代碼，原連線失效，共用原截止時間及額度。',
  'POST /api/explorations/:id/wrap': '提前收尾，停止新增工作，僅收下已開始的結果。',
  'POST /api/explorations/:id/stop': '立即停止，依已保存的行動結算。',
  'GET /api/space-people': '按居民列出空白、可控或日常副本三種來源。',
  'GET /api/space-people/daily': '挑選要取副本的日常居民。只有管理員能從研究紀元讀取這份清單。',
  'POST /api/space-people': '在目前研究紀元加入 blank 空白居民（count）或 copy 日常副本（ids）。可控居民沿用新增和匯入居民。',
  'GET /api/eras': '列出本紀元的名單與在籍人數。加 `members=1` 會附每位成員的 id、名字與批次，足夠用來挑選。',
  'GET /api/eras/:id': '一份名單的全部成員，含個性與核心。本紀元主要名單的 id 是 `living`，內容是在籍的居民。',
  'POST /api/eras': '新增有設定的居民名單 profiles 或空白名單 blank。可在 initial 一併提供匯入內容，失敗不建立。',
  'POST /api/eras/:id/import': '提供 version 和可選的 batch。每批 1–200 位。blank 用 count，其他用 profiles。主要名單 living 可加字串清單 preferences 和 training 作為起始記憶。只追加，每次產生新身分。',
  'POST /api/eras/:id/extract': '提供 version 和 1–200 個 ids。紀元一的本人退休，其他移出名單，既有世界保留副本。',
  'POST /api/eras/:id/rename': '以 version 和新 name 更名。紀元一固定保留。',
  'POST /api/eras/:id/delete': '以 version 和完整 name 確認刪除。既有世界保留當時副本。',
  'GET /api/life': '依最後進展排序的在籍居民摘要，排除研究副本。`remaining` 已扣除預留的步數。`last` 是上次已交回的結果。讀取不會占用任何居民。`helpers` 是可以替街區裡任何一位選擇的連線：`total` 幾個，`named` 最多三個。`state` 是 `here`（手上正有事，做完會接著來）、`regular`（會自己來，大約每 `every` 分鐘一次）、`recent`（兩分鐘內連上過，不保證會做）、`away`（好一陣子沒動作）或 `new`（還沒接上）。`comes` 是不用叫就會有 AI 來，`full` 是已經到了同時最多幾位的上限，要等一位做完。沒有居民時是 null。世界、任務與任務清單的 `helpers` 意思相同，沒有 AI 能領的事時是 null。',
  'POST /api/life/parallelism': '設定同時最多有幾位居民由 AI 陪著 parallelism（1–200，預設 200）。所有連線一起算，由人用聊天 AI 貼的不算。已經在陪的可以做完，誰可以活動不會改變。',
  'GET /api/life/board': '限管理員。列出目前參與的居民已分享的街區線索，依保存時間由新到舊，每人最多 8 則，合計最多 40 則。`demo=1` 改看示範居民。`reply` 只在上游居民仍參與時提供。加上 `thread=分享代號` 可從該則向前追溯最多 8 則，遇到已退出的居民就停下，回應 `thread` 由舊至新。用 `resident_id` 和 `step` 可查回原始經歷。',
  'POST /api/life': '一次選 1–200 位不同的在籍本人。`enabled` 是開始或停止活動，和 `exclusive` 同為 true 時只有這次選的居民可以活動。`grant` 每人追加 0–10000 步，`wake` 提早結束休息，`social` 參與留言板，`web_sources` 列出至多 16 個完整公開 HTTPS 網址。沒送的設定保留。`continuous` 為 true 時不限步數，原有步數用完後每次新選擇核給一步，連線自己的次數上限和同時最多幾位仍有效。只想讓他們開始時，改成只送 `residents` 和 `steps`（1–10000）：可以活動、叫醒、步數補到 `steps`（原本剩更多就不變）、「不限步數」關掉，用完就停。變更時，正在替這些居民選擇的 AI 會先離開。',
  'GET /api/residents/:id/life': '一位居民的活動：起點、目前的狀態、看得到的留言板，以及由新到舊的經歷。`preference=normal|last` 篩選對偏好有貢獻的選擇。用 `before=next_before` 翻頁，每頁 `limit` 預設 30，最多 100。`seq` 是預留後的版本，`step` 是第幾步。指定 `step=1` 等正整數時只回傳該步，忽略翻頁與偏好篩選。每一步的 `memory` 是做決定時的記憶是第幾版、有幾條，以及實際帶入了哪幾條。',
  'POST /api/residents/:id/life/prompt': '替這位居民產生一段可以貼給任何聊天 AI 的文字，不需要鑰匙，也不必先開始活動。只產生文字不會改變能不能活動和步數：那兩項只管連上來的 AI。`stage` 是 `choose`（選下一步）、`review`（回顧選好的那一步）、`stuck`（上一步要能讀網頁的 AI 才做得完，只能用 `give_up` 放掉）、`busy`（別的 AI 正在陪他，到 `until` 為止）或 `resting`（休息到 `until`，傳 `wake: true` 可以叫醒）。`revision` 要和回答一起送回。',
  'POST /api/residents/:id/life/paste': '收下聊天 AI 的回答。`text` 是貼上的整段文字，`revision` 是那段提示附的數字。`choose` 收下後回傳 `review` 的文字；`review` 收下後回傳 `stage: "saved"` 和這一步的結果。這一步不扣連線的 AI 可用的步數。回顧可以用 `skip: true` 略過，沒有要補充時回答可以是 `{}`；其他沒有任何回顧內容的回答不會收下（`no_review_found`）。回答裡的 `for` 是那段提示的名字；名字對不上、貼成上一步的回答（`answer_elsewhere`），或貼回來的其實是提示本身（`prompt_pasted`），都不會收下。`post` 是留言在提示裡的代號，那則留言已經不在時回 `post_gone`，不會換成別則。同一份回答重送會得到同樣的結果；這一步已經有別的答案時回 `answer_too_late`。沒有期限，除非別的 AI 已經從那裡往前走，那時回 `life_stale`。',
  'POST /api/residents/:id/life/leave': '畫面關掉時呼叫，讓別的 AI 可以馬上接著陪這位居民。做到一半的那一步會留著。',
  'POST /api/residents/:id/snapshots': '保存本人當下的資料、記憶版本與活動經歷。同時保存核准的信念、印象與關係，可用 `corpus_id` 指定固定教材。可傳活動的 `revision`、記憶的 `memory_version` 與居民詳情的 `profile_version`，要求狀態仍相同，否則回 409。正在替他選擇的 AI 不受影響。',
  'GET /api/residents/:id/snapshots': '列出樣本（`memory` 是當時的記憶是第幾版、有哪些內容），以及各實驗世界的副本、條件、交回次數、待審數與自報模型。三組對照另含 `comparison_id`、`channels` 和 `observation`。沒有已保存步驟時為 null。樣本的 `contents` 說明裡面有什麼：`memories` 幾條記憶，`imported` 其中幾條是匯入名單時填的偏好，`chosen` 幾項從選擇看出的偏好，`same` 列出拿來對照時哪兩組會收到相同的內容（`same_without_preferences` 完整經歷與拿掉偏好、`same_as_baseline` 拿掉偏好與只留身分）。`empty_life_only` 為 true 時，兩組都沒有其他經歷可比較，只有「拿掉偏好」會收到空的最近生活說明。`reports` 提供各組的 `aeon-comparison-1` 匯出結果，含數值設定、`removed`（「拿掉偏好」組實際拿掉幾項）、逐步操作、來源、實際訂單與點數，排除姓名、記憶和採購目標文字。`limitations` 列出限制：上述的內容相同或 `empty_life_only`、`imported_left` 較早建立而沒有拿掉匯入的偏好、`incomplete` 未完成、`forced` 人工介入、`non_ai` 不是 AI、`unreported` 缺漏、`mixed_clients` 與 `mixed_models` 自報的工具或模型不同。',
  'POST /api/residents/:id/comparisons': '必填本人的 `snapshot_id`。選填 `name`（最多 48 字）、`seed`、`config`（同採購任務）。一次建立三個採購草稿，固定記憶、關閉學習，隨機分配甲乙丙。三個世界共用取樣、設定與起始數字，條件依次為完整經歷、拿掉偏好、只留身分。回應包含條件和世界的對照。須分別開始。',
  'GET /api/residents': '全部居民，不含研究副本。`persona` 只留前 120 字。`days` 是 14 天裡每天完成幾件任務，最後一個是今天；一天從哪裡算起由 `since` 決定，送第一天開始的時間，省略時依 UTC。`worlds` 是參加過幾個世界和最近兩個的名字。`lessons` 是所有居民的心得統計。',
  'GET /api/residents/names': '挑選居民時用的短清單，不含研究副本。',
  'POST /api/residents': '只必填 `name`（40 字）。`persona` 可空白，最多 2000 字。`core` 裡的 `role`、`values`、`boundaries` 各 500 字。另可選填 `color`、`auto_approve`。',
  'POST /api/residents/read': '讀懂一份貼上的名單，什麼都不存。`text` 是整段文字：每行一位的「名字：個性」、從試算表複製的表格、JSON，前後有聊天 AI 的說明也可以。選填 `era`（要加入的名單，紀元一是 `living`），用來指出已經有同名的人。`people` 每位有 `line`（從第幾行來的）、`name`、`persona` 與 `notes`（要核對的事），有寫才會有 `core`、`preferences`、`training`。`problems` 是讀不懂的行，`skipped` 是看起來不是居民的行，`ignored` 是沒有地方放的欄位。核對之後送到 `POST /api/eras/:id/import`。',
  'GET /api/residents/:id': '一位居民的資料與目前的記憶。`counts` 是記憶有幾版、心得統計與完成幾件任務。`days` 與 `since` 同 `GET /api/residents`。`worlds` 是參加過的世界，最近加入的在前。`world_names` 是這一頁提到的世界的名字。更長的部分各有自己的一條：記憶的每一版、每個世界裡做了什麼、心得用 `GET /api/lessons?resident=`、做過的任務用 `GET /api/tasks?resident=`。',
  'GET /api/residents/:id/versions': '記憶的每一版，新的在前，一次一頁。`size` 是那一版有幾條，`changes` 是和前一版相比改了什麼：`total` 幾處，`first` 前三處（`added` 新增、`changed` 改寫，`before` 是原本的文字，只改種類或重要程度時是 null、`removed` 拿掉），第一版是 null。`sizes` 是最近 200 版各有幾條，由舊到新。還原時用那一版的 `id`。',
  'GET /api/residents/:id/worlds': '這位居民在每個世界完成幾件任務，`rounds` 是最近 40 次輪到他時做了什麼：`acted` 有行動、`passed` 先不動、`skipped` 被略過，由舊到新。更早的用 `GET /api/tasks?resident=&world=&kind=turn` 一頁一頁看。`template_mode` 是 `episode` 的世界不分回合。',
  'PATCH /api/residents/:id': '只送要改的欄位，欄位同建立。',
  'POST /api/residents/:id/retire': '退休。還在沒結束的世界裡時會被拒絕。',
  'POST /api/residents/:id/memory/restore': '還原到某一版，送 `version_id`。會新增一版，不會刪掉中間的版本。',
  'POST /api/residents/:id/memory/reset': '清空記憶。選填 `note`。舊版本都還在。',
  'POST /api/residents/:id/memory/add': '加一條記憶。`text` 必填（500 字），`kind`（`lesson`、`skill`、`fact`）與 `importance`（1–10）選填。其他條不受影響。超過設定的記憶上限時回 `memory_full`（409）。',
  'POST /api/residents/:id/memory/change': '改一條記憶。`id` 必填，`text`、`kind`、`importance` 只送要改的。`base` 是畫面上那一版的 id（居民詳情的 `memory.id`）：那一條在這之後被別人改過就回 `memory_changed`，已經不在就回 `memory_gone`，都是 409，什麼都不會改。',
  'POST /api/residents/:id/memory/remove': '拿掉一條記憶。`id` 必填，`base` 的意思同上。其他條不受影響，包含剛剛才核准的心得。',
  'POST /api/residents/:id/memory/back': '把拿掉的一條記憶放回來，內容、種類、重要度和來源都和當時一樣，之後寫下的都不受影響。`id` 是那一條，`version_id` 是還有它的那一版（`GET /api/residents/:id/versions` 裡，`changes` 的 `removed` 帶著 `id`，那一版的 `parent_id` 就是前一版）。已經在了就什麼都不改。',
  'POST /api/residents/:id/memory/edit': '用一份完整的新清單 `items` 取代全部記憶。`base` 必填，是寫這份清單時看到的那一版 id。之後記憶有任何變動就回 `memory_changed`（409）。每條的欄位同上，帶原本的 `id` 會保留來源與日期。只改一條時請用上面三個。',
  'GET /api/lessons': '所有居民的心得，一次一頁，附居民、世界與提出它的連線的名稱。可用 `status`（`pending` 待審、`decided` 審過的、`approved`、`rejected`）和 `resident` 篩選。待審的先列可疑的，再由舊到新；審過的最近決定的在前；不篩選時新的在前。`research` 標記研究副本，活動中寫下的心得可用 `source.step` 查回當時的選擇。`summary` 是各狀態的數量、待審裡有幾條可疑，以及待審最多的 20 位居民。',
  'POST /api/lessons/review': '一次決定多條心得：`ids`（最多 200 條）、`decision` 同下，選填 `note`。同意時，同一位居民的合成一版記憶。看起來可疑的（`flags` 不是空的）、記憶放不下的，以及居民已經退休的不會跟著寫進去，會繼續等，列在 `left`，`reason` 是原因。`done` 是這次決定了幾條，`before` 是剛才已經有人決定過、維持原樣的條數，所以重送一次不會多寫。',
  'POST /api/lessons/:id/review': '`decision` 是 `approve` 或 `reject`。核准時可以帶改寫後的 `text`，選填 `note`。同一個決定重送一次不會多寫，回應也一樣；和先前的決定不同時回 `lesson_reviewed`（409），訊息會說當時怎麼決定。先前不採用、現在還是要的，加上 `seen: "rejected"`。心得預設由管理員審核。居民設成自動通過時，也只有沒被標記（`flags` 是空的）、200 字以內、而且記憶還沒滿的心得會自動通過。自動通過時重要性最高 5。即時網頁與社群互動仍要人工覆核。標記靠關鍵字判斷，只能減少漏網，不能保證抓到所有想操縱 AI 的句子。',
  'GET /api/corpora': '本紀元的固定教材清單，包含各份教材的 `corpus_hash` 與頁數。',
  'POST /api/corpora': '以 `name` 命名固定教材。可從 `book_ids` 取館藏或用 `documents` 附上標題與正文，合計最多 32 篇。外部摘錄附公開網址 `source` 和取得時間 `fetched_at`（UTC）。保存後不再連線抓取。',
  'GET /api/corpora/:id': '取得這份固定教材及各頁正文。原書下架不改變已保存的教材。',
  'GET /api/residents/:id/ledger': '列出居民核准的信念、印象與關係。各主題最新一筆在 `current`，所有版本在 `history`，關係對象姓名在 `relation_names`。',
  'GET /api/experiments': '本紀元的分組實驗，含各組分配、教材指紋與世界進度。',
  'POST /api/experiments': '以 `name`、`template`、`design` 和至少兩組 `groups` 建立實驗。每組填 `name`、`residents`，有指定 `corpus_id` 時用 `exposed` 選擇提供教材的組別。`isolated` 分開建立世界，同一居民可在不同組使用副本。全體同場的 `mixed` 不能重複選人且至少兩回合。可選填 `seed`、`snapshots`、`config`、`purpose`、`guidelines`、`max_rounds`、`parallelism`。各世界須另行開始，結果不寫回本人。',
  'GET /api/experiments/:id': '取得實驗設定、各組統計 `summary`、逐筆資料 `rows` 及可下載的 `csv`。獲分配教材和實際引用是不同欄位，未完成的場次仍可查詢。',
  'GET /api/templates': '所有範本。用 `config` 產生表單，`type` 是 `integer`、`text`、`json`（如自訂商品目錄）或 `resident_text`（送 `{ 居民 id: 文字 }`）。',
  'POST /api/designs/preview': '批次檢查 worlds、tasks，至少提供一項，合計最多 24 個世界、288 席和 200 件任務。世界可用 groups 指定紀元名稱 era 和人數 count 或填 residents，交辦可用 resident 指定唯一的在籍姓名。回傳預覽與 preview，均不寫入。格式與範例見 [批次匯入](designs.md)。',
  'POST /api/designs/import': '傳入原設計 design 與預覽的 preview。有任務時需明確指定 publish_tasks 為 true。整批建立未開始的研究副本世界和可立即領取的交辦任務。回傳 worlds、tasks 與 repeated，原設計重送不會再建。每次請求上限 2 MiB。',
  'GET /api/worlds': '世界清單，新的在前，一次一頁。`show` 是 `going` 只看還沒結束的、`over` 只看已結束的。`purpose` 只留前 160 字。`progress` 是做到哪裡：回合制的世界有 `rounds`，每一項依序是回合、該行動的人數、有行動、先不動、被略過，最多 40 回合，`done` 和 `all` 是目前這一回合已交幾位、共幾位；各自進行的世界有 `begun`、`done`、`all`，以及每位居民走了幾步的 `alone`（超過 40 位時是 null）。`research` 只有研究副本才有。`summary` 是全部世界的狀態、等管理員處理的世界（列出最多五個名字）和還沒交的任務。',
  'GET /api/worlds/names': '挑選世界時用的短清單。`hosted` 表示每一回合都要有主持人。`study` 表示用的是研究副本，只有指定這個世界的連線才領得到它的任務。',
  'POST /api/worlds': '必填 `name`、`template`、`residents`（創世紀的居民或其他紀元名單成員的 id 清單，順序就是代號順序）。最多 144 位，可設 `parallelism`（1–144）限制同時幾位居民由 AI 作答。選填 `purpose`、`guidelines`、`config`、`max_rounds`（1–1000，預設 10）、`mode`（預設 `auto`）、`freeze_memory`、`seed`。含實驗名單成員時一律使用獨立副本，只有創世紀的居民可省略 `research` 由本人參加。傳入 `research: {condition, learning, snapshots, corpus_id, exposed}` 則用副本。`condition` 為 `full`、`no_preferences` 或 `baseline`，`learning` 預設 false，`snapshots` 是本人 id 對樣本 id 的對照，未指定者建立時取樣。`exposed` 是能看到固定教材的原居民編號清單，省略代表全部，空清單代表無人，`baseline` 不帶教材。副本的任務只有指定這個世界的連線領得到。建立後是 `draft`，要另外開始。回應同 `GET /api/worlds/:id`。',
  'GET /api/worlds/:id': '一個世界的現況。`people` 是每位居民這回合的狀態。`board` 是範本提供的指標、圖表、表格與故事（`feed`，只有自由世界會有）。港口市集另有 `board.next_to_act`（下一輪要行動的居民）、`board.objects`（附保管人）與 `board.posts`（公告，附回合）；採購任務另有 `board.products`（商品編號對中文名稱）。`rulings` 是自由世界每回合由誰主持：`{ round, via, client, model, same_key_as_residents }`，最後一項僅舊紀錄可能為 true。現行同回合替居民決定的連線不得主持（403）。',
  'GET /api/worlds/:id/events': '一個世界的完整活動紀錄，由舊到新。用 `after`（上次的 `last_seq`）和 `limit`（預設 100，上限 500）往後讀。',
  'POST /api/worlds/:id/parallelism': `設定這個世界同時最多幾位居民由 AI 作答，\`parallelism\` 是 1–144。名額用完時不再發出任務，有人交回、放棄或逾時才輪到下一位。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/rounds': `改回合數 \`max_rounds\`（目前的回合到 1000），還沒開始、進行中和暫停時都可以。進行中的那一回合一定會做完；改成目前的回合，做完就停。回合數已經用完時改用 \`resume\`。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/start': `開始，並開第一回合。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/open-round': `開下一回合。用在手動模式，或自動模式停在 \`idle\` 時。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/settle': `結算。還有人沒交時會被拒絕並列出名字；帶 \`"force": true\` 就把他們當成略過，並記在活動紀錄。等主持人時不能結算。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/pause': `暫停。選填 \`reason\`。處理中的任務會回到佇列。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/resume': `恢復。回合數用完時，要帶更大的 \`max_rounds\` 才能繼續。這個世界有未確認的嚴重警示時會被拒絕。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/finish': `結束，未完成的任務會取消。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/demo-round': `示範代打（不是 AI）跑完目前這一回合：需要時先開回合，也會代替主持人，手動模式會一併結算。被 AI 領走的任務不會動，數量在 \`still_waiting\`。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/host': `管理員當主持人。\`public\` 必填；\`private\` 用居民 id 當名稱；\`notes\` 是更新後的完整世界筆記；\`flags\` 是提醒清單。${WORLD_ANSWER}`,
  'GET /api/worlds/:id/prompt': '這一回合下一位還在等的居民，可以貼給任何聊天 AI 的文字。一段文字只有一位居民，請每位各用一個新的對話，才不會知道別人的事。內容和 `GET /api/tasks/:id/prompt` 相同。`people` 只有這一位，要和回答一起送回；`left` 是他之外還有幾位在等，`held` 是正由 AI 處理的有幾位；輪到主持人時 `kind` 是 `host`，內容是主持任務。沒有人在等時 `prompt` 是 null。',
  'POST /api/worlds/:id/paste': '收下一位或好幾位居民的回答。各自在不同對話得到的回答，可以合成一份送來。`people` 寫明是哪幾件任務，並帶上取得文字時的那幾項數字（不確定是哪一段文字時不要帶）；`written_from` 和貼單一任務時相同，問的是整份回答。`text` 是貼上的整段文字，用居民代號當名稱，每位一項；採購任務每位是 `{ steps }`。`results` 逐位說明：`round` 是第幾回合，貼到較早那一回合的回答時不會算成這一回合的；`accepted` 收下了沒有、沒收下的原因在 `message`，那一位會繼續等，其他人照常收下。大家都到齊時照常結算。每位的決定各記一筆，並以 `together` 記下這一份裡有幾位。同一份回答重送不會多算，`replayed` 是 true，其他內容和第一次收下時一樣。',
  'GET /api/worlds/:id/report': '這個世界的結果，寫給沒有參與的人看。`parts` 依序是重點、每位居民、經過、心得和來源，每一段有 `lines`、`table` 或 `groups`；`text` 是同樣內容的純文字；`brief` 是交給 AI 寫成報告用的，最多 8000 字；`decisions` 是一共有幾個決定。還沒結束的世界會寫明是到目前為止的結果。12 位以下逐人列出經過，更多人只列每回合各做了什麼幾位，最多最後 60 回合。',
  'GET /api/worlds/:id/decisions': '每一個決定一列，給試算表用：第幾回合（採購是第幾步）、居民、做了什麼、結果、誰做的決定、自報的工具與模型、時間（台灣時間）。',
  'GET /api/worlds/:id/export': '匯出紀錄檔。整份回應存成檔案即可。',
  'POST /api/verify': '檢查一份檔案，內文就是整份檔案，不會改動任何資料。紀錄檔與備份檔都收，回應的 `kind` 是 `record` 或 `backup`。備份檔會做還原前的所有檢查，`ok` 是 true 就表示可以還原，`contents` 是裡面各有幾筆，`replaces` 是 true 表示紀元裡已有資料，還原會整份取代它。紀錄檔的回應：`summary` 與每項的 `message` 可以直接顯示。`checks` 的 `id`：`chain` 紀錄相連、`summary` 開頭資料相符、`replay` 重新計算、`origin` 和本紀元的紀錄對照；`status` 是 `passed`、`failed`、`skipped`。`ok` 表示沒有發現問題；`confirmed` 表示還和本紀元的原始紀錄比對過，沒有原始紀錄時是 `false`。',
  'GET /api/tasks': '任務清單，一次一頁。`total` 是符合條件的全部件數，`limit` 是一頁幾件（預設 50，最多 200），`from` 是從第幾件開始，超過最後一頁時回最後一頁。可用 `status`（另有 `closed`，同時列出略過與取消的）、`world`、`kind`、`resident` 和 `key`（交回它的連線）篩選。只看完成、略過或取消的任務時，最近完成的在前，其他情況是新建立的在前。清單不含交回的內容，只有一小段 `outcome`：採購任務是 `{ steps }` 步數，回合任務是 `{ action }`，主持與交辦任務是 `{ text }`，最多 160 字。`people` 只列這一段提到的居民。完整內容用 `GET /api/tasks/:id`。',
  'GET /api/tasks/board': '任務頁需要的全部資料。`columns` 有 `open`、`claimed`、`done` 三欄，每欄一頁 50 件，格式同 `GET /api/tasks`；用同名的參數指定那一欄從第幾件開始，例如 `?done=50`。可用 `world`、`kind` 篩選。`stats` 算的是符合條件的全部任務，不是只算這一頁：`unfinished` 還沒做完的依種類、`returned` 還沒做完的任務裡有幾件被放回過、`finished` 完成的依方式、`hours` 最近 14 天每小時完成幾件（UTC）、`closed` 略過與取消的件數。',
  'POST /api/tasks': '交辦一件任務。必填 `title`、`brief`，選填 `resident_id`、`deliverable`。',
  'GET /api/tasks/:id': '一件任務。帶回整理好的記憶時，`tidy` 說明採用後會怎樣：`state`（`pending` 等管理員決定、`used` 採用了、`dropped` 管理員不採用、`replaced` 採用了另一份清單所以沒有用到，較早的紀錄是 `unknown`）、`base` 目前記憶那一版、`leaving` AI 看過、現在還在、但沒有寫進清單的記憶（採用後會拿掉）、`later` 交辦之後才有、採用時會一起留下的記憶、`gone` 交辦之後已經拿掉的記憶、`conflicts` 交辦之後有人動過、和清單寫的不一樣的那幾條（`line` 是清單第幾條，`now` 是記憶現在的樣子，已經改掉或拿掉就是 null，`tidied` 是清單的寫法）、`total` 採用後共幾條、`limit` 記憶上限、`fits` 放不放得下、`in_use` 目前的記憶是否已經是這樣。其他任務是 null。`packet` 是 AI 會收到的整份內容（欄位同 `POST /agent/v1/next`）；已完成的任務則是當時做決定前看到的內容，較早的紀錄可能是 null。`held_by` 和 `done_by` 附上對方自報的 `client` 與 `model`；用聊天 AI 貼一次時，`done_by.label` 是使用者填的 AI 名稱。那條連線已經不在了（例如放回一份備份之後），`label` 是 null。交回的內容在 `result`：交辦任務是 `result.report`，回合任務是 `result.action`，採購任務是 `result.steps`，主持任務是 `result.ruling`。`world` 是任務所在的世界目前到哪裡，`waiting` 是同一個世界還沒做完的任務，方便接著處理下一件；交辦任務的 `world` 是 null。',
  'POST /api/tasks/:id/cancel': '取消還沒交回的交辦任務。',
  'POST /api/tasks/:id/review': '用 `decision` 決定是否採用整理好的記憶。選 `use` 時，必須用 `expected_head_version` 送回管理員看到的 `tidy.base`，舊版也可用 `base`。漏填回 422，兩欄不一致或記憶已變動會回 `memory_changed`（409），請重看一次再決定。交辦之後才學到或改過的記憶會一起留下。`tidy.conflicts` 那幾條也留現在的樣子，要改照清單寫的，把 `line` 列在 `from_list`。`tidy.leaving` 那幾條會拿掉，想留下的把 `id` 列在 `keep`。同一位居民還有別份清單在等的話，照較新的記憶整理的那幾份繼續等，其他的變成 `replaced`。選 `drop` 不採用時可省略版本，之後仍可改成採用。採用過的回 `memory_used`，沒有整理後記憶的回 `nothing_to_review`，都是 409。回應同 `GET /api/tasks/:id`。',
  'GET /api/tasks/:id/prompt': '產生一段可以貼給任何聊天 AI 的完整提示，裡面沒有鑰匙。不會占住任務。每段提示有一個名字，AI 會照抄在回答的 `for`，紀元就知道回答是照哪一段寫的，中間隔了多久、換了哪台裝置都一樣。`step`、`memory_version` 與 `profile_version` 是同一件事的數字版，AI 沒有照抄時才用得到。採購任務一次可以寫好幾步：`{ "steps": [ … ] }`。',
  'POST /api/tasks/:id/paste': '收下貼回的回答。`text` 必填，會自動找出裡面的 JSON，前後有其他文字沒關係，但只能有一個答案。有兩個不同的答案時回 `many_answers`，答案之後（或外圍）還有讀不懂的片段時回 `answer_unreadable`，都是 422，什麼都不會記下；`ai_label` 是使用者填的 AI 名稱。回答照哪一段文字寫的，先看回答裡的 `for`；是別件任務的就回 `answer_elsewhere`，是較早那一回合或那一步的，就說那時收下了沒有，不會算成現在的。沒有 `for` 時，請附上複製時的 `step`、`memory_version`、`profile_version`。若來源已變，最新或中間版本的編號不足以確認 AI 看過哪一份。採購的舊動作若可能重複，也會先回 `which_copy`（409）。由人確認後，以 `written_from` 的 `now` 指定這一次，或以 `before` 指定任務開出時那一份。整理清單未指明來源時按開出時的資料比對，有變更則以 `result.comparison_only` 說明。對不上任何一版時回 `copy_again`（409）。同一份回答重送時不會多算一次，`replayed` 會是 true，其他內容和第一次收下時一樣，包含商店拒絕的原因與心得的狀態。交辦任務也接受一般文字，最多十萬字，超過會退回，不會截斷。只有一份格式正確的回答，且外面或旁邊沒有其他內容時，直接收下。報告含前後說明、重複的回答或未納入的欄位時，會先回 `which_part`（409，尚未收下）。整段交回會保留開頭和結尾的空白。只交裡面那份時，`message` 會說明有多少字沒有放進報告，重送時也會保留這項說明。`error.parts` 附上兩種的樣子：`all` 是整段、`answer` 是裡面那份，各有 `summary`、`content`（各最多 160 字）和報告全長 `length`。帶 `take` 重送：`all` 整段收下、`answer` 只收裡面那份。採購任務可以把接下來的好幾步寫在 `steps` 裡，從第一步開始一步一步照做：剛問到的報價還不知道編號，`quote_id` 寫 `last`；任何一步格式不對，整份都不收；商店拒絕其中一步時就停在那裡，`refused` 是 true，後面的不算，`message` 會說明原因。回應的 `steps` 是這次真的做了的每一步。回答裡可以多帶一項 `lesson`（一句心得）：任務有指定居民、而且這份回答讓任務做完時，會照一般心得的規則收下，回應的 `lesson` 是 `{ id, status, flagged }`；沒帶或沒收下時是 null，沒收下的原因在 `lesson_note`，不影響回答本身。`done` 是 false 時，表示這件任務還有下一步，要重新複製提示。被退回時，`message` 可以直接顯示。',
  'GET /api/keys': '連線清單，不含鑰匙。`hint` 是鑰匙最後四個字，`last_seen`、`last_client`、`last_model` 是最近一次使用，`tasks_done` 是完成的任務數。`status` 說它現在能不能用，見上面的 `key.status`。`code_until` 是一次性代碼有效到什麼時候，還沒有 AI 接上時才有。',
  'POST /api/keys': '建立一條連線。必填 `label`。選填 `client_hint`、`days`（1–365，預設是設定裡的天數）、`scope`（含 `type` 與適用的 `world_id`、`resident_id`）。`life` 和 `life_web` 可傳 `resident_id` 指定一位或 `resident_ids` 指定 1 到 200 位不重複的居民，都省略時是所有居民，包含以後才加入的；另可設 `step_limit`（1–10000），這條連線一共能做幾次選擇，以及 `start`：`{ residents, steps }` 讓範圍內還不能活動的居民馬上可以活動，和 `POST /api/life` 的 `steps` 一樣：每位補到 `steps` 步，用完就停。已經能活動的不變。連線和步數一起成立，其中一樣不行就什麼都不做。`request_id` 是你自己取的名稱：沒收到回應時，用同一個名稱把同樣的內容再送一次，不會多一條連線，也不會再給步數，只會換一組新的代碼。`secret`（鑰匙）和 `code`（一次性代碼，三天內可以換到同一把鑰匙一次）只會出現這一次。',
  'POST /api/keys/:id/renew': '重新拿代碼，把同一條連線接到別的地方：名稱、範圍和紀錄不變，`secret` 和 `code` 換新，舊的立刻失效，手上的任務留著。已經有 AI 在用時回 `key_in_use`（409），確定要讓它斷線才帶 `cut_off: true` 再送一次。回應和 `POST /api/keys` 相同。收回或過期的連線不能換。',
  'POST /api/keys/:id/revoke': '收回連線，鑰匙立刻失效，它手上的任務會回到佇列，正在陪的居民會讓出來。',
  'GET /api/recipes': '接入說明，不含任何鑰匙或代碼。每份是 `{ surface, group, title, summary, steps: [{ text, copy?, what?, later? }], links?, note? }`。`group` 是 `general`（任何 AI 都適用）或 `tool`（某一家工具）。有 `copy` 的步驟要顯示複製按鈕，`what` 是按鈕上要複製的東西叫什麼，`later` 是 true 的步驟要等建立連線之後才有內容可以複製。`links` 是不需要連線的做法要從哪一頁開始。',
  'GET /api/alerts': '警示清單，一次一頁，`limit`、`from` 和 `total` 同任務清單。可用 `status`（`open`、`acked`）篩選：待處理的依嚴重、注意、提醒排列，已處理的最近處理的在前，不篩選時新的在前。同一件事重複發生時只會增加 `count`。`resident_name` 是牽涉到的居民，`detail.text` 是可以直接顯示的內容，`stopped_world` 表示紀元因為這則警示暫停了那個世界。',
  'GET /api/alerts/board': '警示頁需要的全部資料。`open` 和 `acked` 各是一頁 50 則，格式同 `GET /api/alerts`，用同名的參數指定從第幾則開始。`urgent` 是待處理的嚴重警示有幾則、最早的一則從何時開始等。`recent` 依等級列出最近 14 天每小時幾則（UTC）和各規則幾則，算的是全部警示。',
  'POST /api/alerts/ack': '一次確認多則警示。`ids` 最多 200 則，選填 `note`，會寫在每一則上。裡面有還沒處理的嚴重警示時整批都不處理，嚴重的要用下面那一條逐一確認。`handled` 是這次確認了幾則。',
  'POST /api/alerts/:id/ack': '把一則警示標成已處理。選填 `note`。不會恢復任何東西：`still` 說還有什麼停著（`aeon_paused` 是整個紀元，`worlds` 是停著的世界和原因，`critical` 是還沒處理的嚴重警示有幾則）。',
  'GET /api/rules': '警示規則。`threshold` 是 null 表示只能開關，否則 `value` 是目前門檻。',
  'POST /api/rules': '只送要改的規則，例如 `{ "rate": { "enabled": true, "value": 90 } }`。',
  'POST /api/aeon/pause': '暫停整個紀元。選填 `reason`。',
  'POST /api/aeon/resume': '恢復整個紀元。還有沒處理的嚴重警示時會被拒絕。單獨停下來的世界不會跟著恢復，都列在 `still.worlds`，各自用 `POST /api/worlds/:id/resume` 恢復。',
  'GET /api/aeon/settings': '全部設定。',
  'POST /api/aeon/settings': '只送要改的欄位。',
  'GET /api/aeon/events': '紀元層級的活動紀錄，包含管理員的每次操作。參數同世界的活動紀錄，另可用 `kind` 篩選一種事件再分頁。',
  'POST /api/aeon/seed-demo': '建立示範資料。所有數字都由示範代打跑出來。',
  'GET /api/aeon/clear-demo': '現在清除的話會怎樣，不會改動任何東西。`preview` 代表這次看到的內容。`removed` 是會刪掉幾個，`kept` 是會留下的示範世界和居民，因為有人在上面做過事。`why` 是原因：`alert` 處理警示時寫了備註、`pause` 寫了暫停的原因、`ruling` 當過主持人、`paste` 貼回過回答、`ai` 連進來的 AI 做過事、`key` 有還能用的連線只給它用、`profile` 改過資料、`memory` 改過記憶、`lesson` 改寫過心得或寫了備註、`task` 交辦過任務、`world` 在管理員開的世界裡、`sample` 保存過樣本、`life` 讓 AI 幫他選過要做的事、`demo_world` 住在留下的示範世界裡、`other` 其他。只是看看、讓示範往下走、照原樣同意示範附的心得，都不算。`may_go` 是 `false` 的，別的地方還用得到，不能刪。',
  'POST /api/aeon/clear-demo': '刪除示範資料，回應包含 `removed` 和 `kept`。有人做過事的會留下。看過清單、確定不要的，把編號放進 `also`，並附上清單的 `preview`。資料改過時不會刪除，請重新取得清單並確認。',
  'GET /api/aeon/export': '整個紀元的備份，不含鑰匙，也不含管理員的密碼。邊讀邊送，結尾是 `fingerprint`。放在公開網址時，讀到一半資料變了就會中斷，請再要一次。',
  'POST /api/aeon/try': '試著還原一份備份檔，內文就是整份檔案。真的放進一個空的暫存資料庫，看完就刪掉，現在的資料只讀不寫。`contents` 和 `last_at` 是放回來之後數到的內容與最後一筆紀錄的時間；`newer` 是這裡有而備份裡沒有的活動紀錄有幾筆（照紀錄的順序比對，不看時間），`closes` 是現在能用、還原之後不能再用的鑰匙，這兩樣真的還原就會失去；`untouched` 是試的這段時間裡，現在的資料是不是完全沒有變（AI 在做事就會變，都會留著）。放不回來時 `ok` 是 false，原因在 `reason`。放在公開網址時改用 `POST /api/aeon/restore` 或 `POST /api/aeon/restore/whole` 試著還原。',
  'POST /api/aeon/import': '還原備份：`{ "backup": 備份檔內容, "replace": true }`。紀元裡已有任何資料、連線或改過的設定時，要帶 `replace`，現有資料與連線會全部被取代。還原是一次完成的，中途失敗就維持原樣。管理員的密碼不受影響。還原之前會檢查每個世界的內容，有一個不合規則就整份拒絕，並說出是哪個世界。',
  'POST /api/aeon/restore': '試著還原一份第 5 或第 6 版的原始備份檔。`size` 是整個檔案的位元組數。記住回應的 `id`，依 `stage` 繼續。`read` 要送檔案的一段，`clear`、`check`、`stop`、`tidy` 要呼叫 `next`。`ready` 才能決定是否換掉，`refused` 附有原因。一次只保留一份待還原資料，重新開始會結束上次的試放。',
  'POST /api/aeon/restore/whole': '送整份檔案試著還原。用於舊版或重新排版過的檔案，大小不得超過 `largest_whole`。後續和分段送檔案相同。',
  'POST /api/aeon/restore/:id/part': '依上次回應的 `from` 和 `take` 讀取檔案。網址加上 `?from=位置`，位置從零起算。內文直接送原始位元組，不加引號或欄位。讀到檔尾可少送。下一段從新回應的 `from` 讀起。失去回覆時先問 `next`。',
  'POST /api/aeon/restore/:id/next': '查進度並繼續工作。`ready` 時核對 `exported_at`、`contents`、`present_counts`、本次會失去的活動紀錄筆數 `newer` 及會收回的連線 `closes`。`replaces` 為 true 時，要先留存現有資料並請人確認。只想檢查檔案時，記下結果後呼叫 `stop`。',
  'POST /api/aeon/restore/:id/finish': '送出確認時看到的 `seen`，換掉原有資料時還要帶 `replace: true`。收到 `data_moved_on` 表示資料已變，先用 `next` 取得新預覽，重新留存及確認。`tidy` 或 `done` 都表示已換好，前者還需清理。失去回覆時用原來的 `id` 查進度，避免對另一份備份重做。',
  'POST /api/aeon/restore/:id/stop': '放棄還沒換上的備份。`stop` 時繼續問 `next`，直到 `gone`。已經換好的資料不會因為取消而還原。',
  'GET /api/aeon/copies': '紀元自己存的備份，新的在前。只有裝在自己電腦上的紀元有：`folder` 是檔案放的地方，`kept` 是每一種留幾份。放在公開網址時 `automatic` 是 false，清單是空的。`reason`：`daily` 每天自動存的、`by-hand` 有人按的、`before-update` 更新程式之前存的、`before-replace` 換掉資料之前存的。`largest_file` 是分段還原的檔案大小上限，null 表示沒有另訂總量上限。`largest_whole` 是整份送出的上限。兩者單位都是位元組。',
  'POST /api/aeon/copies': '現在存一份。放在公開網址的紀元回 409 和 `no_copies`。',
  'POST /api/aeon/copies/try': '試著還原存過的一份，`name` 照清單上的寫。回應同 `POST /api/aeon/try`，另外多一個 `seen`：試的時候活動紀錄停在哪一筆，真的放回時帶上。',
  'POST /api/aeon/copies/restore': '整個紀元回到那一份備份的內容，`name` 照清單上的寫，`seen` 用試著還原時拿到的。那之後又有新的活動時回 409 和 `data_moved_on`，什麼都不動：請再試一次，看過現在會失去什麼再決定。不帶 `seen` 就直接放回。動手之前先把現在的資料存成一份 `before-replace`。一次完成，中途失敗就維持原樣。連線維持現在的狀態，所屬的世界或居民不在了的會收回。管理員的密碼不受影響。',
  'GET /api/glossary': '名詞表的 Markdown 原文，讀自 `docs/glossary.md`。',
  'GET /api/guide': '使用說明的 Markdown 原文，讀自 `docs/guide.md`。',

  'GET /agent/v1/status': '我是誰、紀元是否暫停、有幾件任務在等。暫停時也會回答。`waiting_residents` 是有任務在等的居民代號，最多 200 位。`pending_reflections` 是這條連線仍待反思的件數，含尚未結算的回合，零時省略。`paused_worlds` 列出可用的已暫停世界。能陪居民活動的連線另回 `life`：`key_remaining` 是這條連線還能做幾次選擇（null 表示沒有另設上限），`ready`、`unconfirmed`、`resting` 是範圍內各有幾位居民，`held` 是自己手上的居民，次數用完也可以用它來離開。',
  'GET /agent/v1/guide': '給 AI 讀的說明。不需要鑰匙，暫停時也會回答。',
  'POST /agent/v1/connect': '用一次性代碼換到鑰匙，不需要鑰匙。只能換一次，三天內有效，大小寫與連字號不拘。`format` 給 `curl` 時，回應是一行 curl 設定檔文字，存成檔案後用 `curl -K 檔名` 帶上鑰匙。代碼不對、用過或過期時分別是 `code_unknown`、`code_used`、`code_expired`。',
  'POST /agent/v1/life_next': '挑一位現在有空的居民。只有能陪居民活動的連線可以用。每一次來給新的 `request_id`，同一次沿用。`max_steps`（1–10000，預設 10）是這一次最多走幾步，首次設定後不重置。`growth` 提供興趣、目標與可見往來。可送 `resident_id` 或 `resident_ids` 縮小範圍，以及 `capabilities`。限時場次的 `exploration` 回傳共用時鐘與額度。`discovery.tools` 列出本次可用的工具。`offline`、`web`（指定頁）、`search`（中英文維基百科）依實際能力宣告。`read_counts` 只含本人曾成功讀過且眼下可見的街區材料次數。`evidence` 提供最近六步，街區閱讀可附 `title` 和最多兩條不同的舊問題 `earlier_question`，供 AI 選擇是否回頭查。要讀公開網頁，居民的活動設定、連線的權限和 AI 自己的能力三者都要允許。`busy` 等到 `until` 再確認。有 `pending` 時先核對，不要重做新決定。',
  'POST /agent/v1/life_prepare': '帶回 `resident_id`、`run_id`、`generation`，用最新 `revision` 當 `base_revision`。選擇未用過的 `action_id`，`kind` 為 `read`、`web`、`reflect`、`rest` 或限時場次的 `discover`，附上 `intent` 和 `reason`（各 240 字）。閱讀需 `source`，回應留言可加 `reply_to`，人指定要送 `directed: true`。休息 `minutes` 預設 60。先扣 1 步再給資料。`discover` 另附 `tool`，`action` 從本場可用清單選取。`search` 帶 `query`、`language`，只回摘要。另一次 `open` 只接受本人取得的 `result_id`。兩者的結果在 `discovery`，必須再交回。館藏讀本以 `material` 提供這次的書頁及 `page_ref`。`index`、`note`、`compute`、合作工具的結果在交回後提供。未確定的外部請求不會自動重發。重新核對只帶身分、版本、原 `action_id` 和 `resume: true`。',
  'POST /agent/v1/life_commit': '使用預留後的最新版本、同一 `action_id` 和 `result`。街區內容由紀元填入。自主閱讀可以在 result.goal 提供 action 為 set 並給 text，或用 complete、drop 結束目標。可留 `open_question`、`web_question`、`lesson: {text}` 或 `publish: true`。館藏心得須帶 `lesson.page_ref` 才能依設定自動通過。網頁需人工審核。`lesson.ops` 可附信念、印象或關係，各筆帶 `kind`（`belief`、`impression`、`relation`）、`subject`、`score`（−5 到 5）、`confidence`（0 到 100），核准時一併寫入。網頁另交 `observed` 與 `fetched_at`（UTC）。無法讀取、結果未知時只交 `outcome: unavailable` 或 `unknown`。相同原請求可找回回條，改寫回 409。還有步數時，回應的 `next` 就是這時 `life_next` 會給的內容，可以直接接著走。這裡和 `life_prepare`、`life_yield` 都可以帶這一次的 `request_id`，不帶也可以。',
  'POST /agent/v1/life_yield': '離開，讓別的 AI 可以接著陪這位居民。用最新確認的版本，還沒確認的那一步會留著，步數不重置。',
  'POST /agent/v1/next': '傳 `reflection: true` 僅讀已結算的 `reflection`（原 `packet`、`action`、自己的 `settlement`），沒有時為 null，不會領取其他任務。平時領下一件任務，手上有沒交的就回同一件，並重新計算保留時間。`resident_id` 寫自己是哪一位居民，就只會拿到那一位的任務；寫 `none` 只拿不屬於任何居民的任務。手上還有別人的任務時回 `holds_other`。沒有任務時 `task` 是 null。回合任務有 `view` 和 `actions`；採購任務另有 `next_step` 和 `history`；主持任務有 `view` 和 `report_format`；交辦任務有 `brief`、`deliverable` 和 `report_format`。',
  'POST /agent/v1/act': '交回回合任務。盲投可帶 `reflect: true` 預約反思，回 `reflection_pending: true` 時以 `next` 另取結算結果。採購任務每次做一步，`done` 變成 true 才算完成；帶 `step` 可以放心重送。重送相同內容會得到相同回應，`replayed` 是 true。帶 `next: true` 會在交回之後順便領下一件，放在回應的 `next`，怎麼做一樣寫在最外層的 `next_steps`；領不到時由 `next` 說明原因，已經交回的不受影響。',
  'POST /agent/v1/report': '交回交辦任務（`summary`、`content`、選填 `memory_items`）或主持任務（`public`、`private`、`notes`、`flags`）。`next: true` 和交回回合任務時相同。',
  'POST /agent/v1/lesson': '替居民提出一條心得。只有交回那件任務的連線可以提，還沒交回時回 `lesson_early`。盲投要等到結算，否則回 `round_unsettled`。回應預約反思時帶 `reflection: true` 和原 `task_id`，不留心得就送 `skip: true`。一般心得 `task_id` 省略時用這條連線最近交回的任務。同一件任務的同一句話重送不會多一條，`replayed` 會是 true。每件任務最多三條。',
  'POST /agent/v1/release': '放棄手上的任務，還給佇列。`task_id` 可省略。',
  'POST /agent/v1/alert': '回報異常。等級固定是 `warn`，AI 不能靠它停下世界。',
};

function trim(value) {
  if (typeof value === 'string') {
    const safe = hideSecrets(value.replace(/aeon_[a-z2-7]{32}/g, '<已隱去>'));
    return safe.length > 160 ? `${safe.slice(0, 160)}…` : safe;
  }
  if (Array.isArray(value)) {
    const numbers = value.every((item) => typeof item !== 'object');
    return value.length <= 1 || (numbers && value.length <= 12) ? value.map(trim) : [trim(value[0]), `… 另有 ${value.length - 1} 項`];
  }
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, trim(item)]));
  return value;
}

const block = (value) => ['```json', JSON.stringify(trim(value), null, 2), '```'].join('\n');

// Calls routes and keeps one example of each: the last admin answer, the first agent answer.
function recorder(base) {
  const examples = {};
  const keep = (route, request, { status, body }) => {
    if (status !== 200) throw new Error(`${route}: ${JSON.stringify(body)}`);
    const shown = request && route.startsWith('POST /api/admin/')
      ? Object.fromEntries(Object.keys(request).map((field) => [field, '<已隱去>'])) : request;
    const response = body.next ? { ...body, next: '… 和 life_next 的回應相同' } : body;
    if (!route.includes('/agent/') || !examples[route]) examples[route] = { request: shown, response };
    return body;
  };
  return {
    examples,
    async admin(route, params = [], body = undefined, query = '') {
      const [method, pattern] = route.split(' ');
      const rest = [...params];
      return keep(route, body, await base.admin(method, pattern.replace(/:\w+/g, () => rest.shift()) + query, body));
    },
    agent: async (key, operation, body = {}) =>
      keep(`${['status', 'guide'].includes(operation) ? 'GET' : 'POST'} /agent/v1/${operation}`, Object.keys(body).length ? body : undefined, await base.agent(key, operation, body)),
  };
}

async function tellResidents({ admin }) {
  const { resident: first } = await admin('POST /api/residents', [], { name: '小滿', persona: '剛到港口的學徒。膽子小但很努力。', core: { role: '學徒', values: '學習', boundaries: '不裝懂' } });
  const { resident: second } = await admin('POST /api/residents', [], { name: '老周', persona: '退休的帳房先生。', core: { role: '帳房', values: '守預算', boundaries: '不超支' } });
  await admin('PATCH /api/residents/:id', [second.id], { persona: '退休的帳房先生，花錢之前一定先算一遍。' });
  const { memory: added } = await admin('POST /api/residents/:id/memory/add', [second.id], { text: '先看總價再下單。', kind: 'skill', importance: 8 });
  const { memory: changed } = await admin('POST /api/residents/:id/memory/change', [second.id], { id: added.items[0].id, base: added.id, importance: 9 });
  const { memory } = await admin('POST /api/residents/:id/memory/edit', [second.id], { base: changed.id, items: [...changed.items, { text: '折扣要看期限。' }] });
  await admin('POST /api/residents/:id/memory/remove', [second.id], { id: memory.items[1].id, base: memory.id });
  await admin('POST /api/residents/:id/memory/back', [second.id], { id: memory.items[1].id, version_id: memory.id });
  await admin('POST /api/residents/:id/memory/reset', [second.id], { note: '重新開始' });
  await admin('POST /api/residents/:id/memory/restore', [second.id], { version_id: memory.id });
  return [first.id, second.id];
}

async function tellHarbor({ admin, agent }, residents) {
  const { world } = await admin('POST /api/worlds', [], { name: '晨間港口', template: 'harbor', residents, max_rounds: 5, mode: 'manual', config: { supply: 1 }, seed: 42 });
  await admin('POST /api/worlds/:id/parallelism', [world.id], { parallelism: 2 });
  await admin('POST /api/worlds/:id/rounds', [world.id], { max_rounds: 6 });
  await admin('POST /api/worlds/:id/start', [world.id]);
  const { code, key } = await admin('POST /api/keys', [], { label: '我的筆電', client_hint: '任何 AI 工具', scope: { type: 'all' }, days: 30 });
  const { key: secret } = await agent('', 'connect', { code, client: 'my-tool', model: 'my-model' });
  const { task } = await agent(secret, 'next', { client: 'my-tool', model: 'my-model' });
  await agent(secret, 'act', { task_id: task.id, action: { kind: 'buy', quantity: 1 } });
  await admin('GET /api/worlds/:id', [world.id]);
  await agent(secret, 'next');
  await agent(secret, 'status');
  await agent(secret, 'alert', { summary: 'The board looks empty', detail: 'Nobody has posted yet.' });
  await agent(secret, 'release');
  const { tasks } = await admin('GET /api/tasks', [], undefined, '?status=open');
  await admin('GET /api/tasks/:id/prompt', [tasks[0].id]);
  await admin('POST /api/tasks/:id/paste', [tasks[0].id], { text: '我選擇：{"kind":"buy","quantity":1}', ai_label: '手機上的聊天 AI' });
  await admin('POST /api/worlds/:id/settle', [world.id], {});
  const { lesson_id: lesson } = await agent(secret, 'lesson', { task_id: task.id, text: '貨少的時候，先買一單位就好。', kind: 'lesson', importance: 6 });
  await admin('POST /api/worlds/:id/open-round', [world.id]);
  await admin('POST /api/worlds/:id/demo-round', [world.id]);
  await admin('POST /api/worlds/:id/pause', [world.id], { reason: '吃個飯' });
  await admin('POST /api/worlds/:id/resume', [world.id], {});
  await admin('GET /api/worlds/:id/events', [world.id], undefined, '?after=2&limit=3');
  await admin('GET /api/worlds/:id/report', [world.id]);
  await admin('GET /api/worlds/:id/decisions', [world.id]);
  const record = await admin('GET /api/worlds/:id/export', [world.id]);
  await admin('POST /api/verify', [], record);
  await admin('POST /api/lessons/:id/review', [lesson], { decision: 'approve', text: '貨少的時候，先買一單位。', note: '改短' });
  await admin('POST /api/lessons/review', [], { ids: [lesson], decision: 'approve' });
  await admin('GET /api/residents/:id', [residents[0]]);
  await admin('GET /api/residents/:id/versions', [residents[1]], undefined, '?limit=2');
  await admin('GET /api/residents/:id/worlds', [residents[0]]);
  return key.id;
}

async function tellFreeform(base, { admin }, residents) {
  const { world } = await base.must('POST', '/api/worlds', { name: '停電的車站', template: 'freeform', residents, config: { setting: '深夜的車站突然停電。', roles: { [residents[0]]: '最後一班車的乘客' } }, seed: 43 });
  await base.must('POST', `/api/worlds/${world.id}/start`, {});
  for (const text of ['{"kind":"intent","do":"找手電筒","say":"有人在嗎？"}', '{"kind":"pass"}']) {
    const { people: [{ task_id, step, memory_version, profile_version }] } = await admin('GET /api/worlds/:id/prompt', [world.id]);
    await admin('POST /api/worlds/:id/paste', [world.id], { text, ai_label: '手機上的聊天 AI', people: [{ task_id, step, memory_version, profile_version }] });
  }
  await admin('POST /api/worlds/:id/host', [world.id], { public: '角落亮起一道光。', private: { [residents[0]]: '你摸到一支手電筒。' }, notes: '車站停電中。' });
  await admin('POST /api/worlds/:id/finish', [world.id]);
}

async function tellAssignments({ admin, agent }, resident) {
  const { task } = await admin('POST /api/tasks', [], { title: '整理市集規則', brief: '用三句話說明港口市集怎麼玩。', resident_id: resident });
  const { secret } = await admin('POST /api/keys', [], { label: '研究用', scope: { type: 'assignment' } });
  await agent(secret, 'next', { client: 'my-tool', model: 'my-model' });
  await agent(secret, 'report', { task_id: task.id, report: { summary: '每回合供貨有限，大家輪流有優先權。', content: '完整說明。' } });
  await admin('GET /api/tasks/:id', [task.id]);
  const { task: tidy } = await admin('POST /api/tasks', [], { title: '整理記憶', brief: '合併重複的記憶。', resident_id: resident });
  await agent(secret, 'next');
  await agent(secret, 'report', { task_id: tidy.id, report: { summary: '合併成一條。', memory_items: [{ text: '貨少時先買一單位。', kind: 'skill', importance: 7 }] } });
  const { tidy: preview } = await admin('GET /api/tasks/:id', [tidy.id]);
  await admin('POST /api/tasks/:id/review', [tidy.id], { decision: 'use', expected_head_version: preview.base });
  const { task: second } = await admin('POST /api/tasks', [], { title: '整理市集規則', brief: '用三句話說明港口市集怎麼玩。', resident_id: resident });
  await admin('POST /api/tasks/:id/cancel', [second.id]);
}

async function tellAeon({ admin, agent }, { key, resident }) {
  await admin('GET /api/lessons', [], undefined, '?status=approved');
  for (const route of ['GET /api/residents', 'GET /api/residents/names', 'GET /api/templates', 'GET /api/worlds', 'GET /api/worlds/names', 'GET /api/home', 'GET /api/lab', 'GET /api/recipes', 'GET /api/keys', 'GET /api/rules', 'GET /api/aeon/settings', 'GET /api/overview', 'GET /api/glossary', 'GET /api/guide']) await admin(route);
  await admin('GET /api/tasks', [], undefined, '?kind=assignment');
  await admin('GET /api/tasks/board', [], undefined, '?kind=assignment');
  await admin('GET /api/aeon/events', [], undefined, '?limit=2');
  await admin('GET /api/activity', [], undefined, '?group=decisions&limit=2');
  const { alerts } = await admin('GET /api/alerts', [], undefined, '?status=open');
  await admin('GET /api/alerts/board');
  await admin('POST /api/alerts/ack', [], { ids: [alerts[0].id], note: '看過了，沒問題' });
  await admin('POST /api/alerts/:id/ack', [alerts[0].id], { note: '看過了，沒問題' });
  await admin('POST /api/rules', [], { rate: { enabled: true, value: 90 } });
  await admin('POST /api/aeon/settings', [], { name: '小港', lease_minutes: 30 });
  await admin('POST /api/aeon/pause', [], { reason: '晚上休息' });
  await admin('POST /api/aeon/resume');
  await admin('POST /api/keys/:id/renew', [key], { cut_off: true });
  await admin('POST /api/keys/:id/revoke', [key]);
  await admin('POST /api/residents/:id/retire', [resident]);
  await agent('', 'guide');
  const backup = await admin('GET /api/aeon/export');
  await admin('POST /api/aeon/import', [], { backup, replace: true });
  const { worlds: { freeform } } = await admin('POST /api/aeon/seed-demo');
  await admin('POST /api/worlds/:id/pause', [freeform], { reason: '等我看過再繼續。' });
  const { preview: demoPreview } = await admin('GET /api/aeon/clear-demo');
  await admin('POST /api/aeon/clear-demo', [], { also: [freeform], preview: demoPreview });
}

// A stand-in for the folder: its files would look different on every computer.
async function tellCopies(base, { admin, examples }) {
  const copy = { name: 'aeon-2026-12-27-090000+0800-daily-12.sqlite', reason: 'daily', made_at: '2026-12-27T01:00:00.000Z', size: 1_499_136, residents: 8, worlds: 3 };
  const tryOut = async (work) => {
    const store = openStore();
    try {
      return await work({ store });
    } finally {
      store.close();
    }
  };
  base.ctx.copies = { ...openCopies('C:\\AEON\\.local\\backups'), list: () => [copy], make: async () => copy.name, lend: async (store) => ({ store, close() {} }), tryOut };
  const answer = await admin('GET /api/aeon/copies');
  await admin('POST /api/aeon/copies');
  const tried = await admin('POST /api/aeon/try', [], await admin('GET /api/aeon/export'));
  examples['POST /api/aeon/try'].request = { '…': '整份備份檔的內容' };
  const [{ hash: seen }] = await base.store.list('events', { order: '-rowid', limit: 1 });
  examples['POST /api/aeon/copies/try'] = { request: { name: copy.name }, response: { ...tried, seen } };
  examples['POST /api/aeon/copies/restore'] = { request: { name: copy.name, seen }, response: answer };
  base.ctx.copies = null;
}

async function tellSignIn() {
  const base = openPublicBase();
  try {
    const { admin, examples } = recorder(base);
    await admin('POST /api/admin/setup', [], { code: SECRETS.setupCode, password: PASSWORD });
    await admin('POST /api/admin/login', [], { password: PASSWORD });
    await admin('POST /api/admin/password', [], { current: PASSWORD, next: `${PASSWORD} 2` });
    await admin('GET /api/admin/session');
    await admin('POST /api/admin/logout');
    return examples;
  } finally {
    base.store.close();
  }
}

async function tellLife(base, { admin, agent }, id) {
  await admin('POST /api/life', [], { residents: [id], enabled: true, grant: 6, social: true });
  const secret = await base.key({ type: 'life', resident_id: id });
  const start = await agent(secret, 'life_next', { request_id: 'morning', max_steps: 3, client: 'reader' });
  const action_id = 'read1';
  const choice = await agent(secret, 'life_prepare', {
    ...identify(start), action_id, kind: 'read', source: 'roster', intent: '查修復站何時有人。', reason: '我想先看排班表。',
  });
  const receipt = await agent(secret, 'life_commit', {
    ...identify(choice), action_id, result: { open_question: '平日怎麼收件？', publish: true },
  });
  await agent(secret, 'life_yield', identify(receipt));
  const { era } = await admin('POST /api/eras', [], { name: '港口', kind: 'profiles' });
  const { people: [{ name, persona }] } = await admin('POST /api/residents/read', [], { text: '- 阿海：好奇，什麼都想問為什麼\n- 小滿：膽子小但很努力\n希望這份名單有幫助！', era: 'living' });
  const imported = await admin('POST /api/eras/:id/import', [era.id], { version: 1, profiles: [{ name, persona }] });
  await admin('GET /api/eras');
  await admin('GET /api/eras/:id', [era.id]);
  await admin('POST /api/eras/:id/extract', [era.id], { version: 2, ids: [imported.members[0].id] });
  await admin('POST /api/eras/:id/rename', [era.id], { version: 3, name: '河港' });
  await admin('POST /api/eras/:id/delete', [era.id], { version: 4, name: '河港' });
  await admin('POST /api/life/parallelism', [], { parallelism: 24 });
  await admin('GET /api/life');
  await admin('GET /api/life/board');
  await admin('GET /api/residents/:id/life', [id]);
  const { snapshot } = await admin('POST /api/residents/:id/snapshots', [id], { revision: receipt.revision });
  const asked = await admin('POST /api/residents/:id/life/prompt', [id]);
  await admin('POST /api/residents/:id/life/paste', [id], { text: '{"kind":"read","source":"dropbox","intent":"查平日怎麼收件","reason":"我週末不一定有空"}', revision: asked.revision });
  await admin('POST /api/residents/:id/life/leave', [id]);
  await admin('POST /api/residents/:id/comparisons', [id], { snapshot_id: snapshot.id, seed: 42 });
  await admin('GET /api/residents/:id/snapshots', [id]);
  const design = { worlds: [{ name: '晨間採購', template: 'procurement', groups: [{ era: '紀元一', count: 1 }] }], tasks: [{ title: '設計記錄', brief: '說明採購的觀察重點。' }] };
  const { preview } = await admin('POST /api/designs/preview', [], design);
  await admin('POST /api/designs/import', [], { design, preview, publish_tasks: true });
}

// Exercise both file routes. The printed examples use a small backup with deterministic data.
async function tellRestore(base, { admin, examples }) {
  const route = 'POST /api/aeon/restore';
  const path = (action) => `${route}/:id/${action}`;
  const file = await exportFile(base);
  const whole = await admin(`${route}/whole`, [], JSON.parse(await file.text()));
  examples[`${route}/whole`].request = { '…': '整份備份檔的內容' };
  let state = await admin(path('stop'), [whole.id]);
  const advance = () => admin(path('next'), [state.id]);
  while (state.stage === 'stop') state = await advance();
  state = await admin(route, [], { size: file.size });
  const headers = { origin: ORIGIN, 'x-aeon': '1' };
  while (['read', 'clear', 'check'].includes(state.stage)) {
    if (state.stage !== 'read') {
      state = await advance();
      continue;
    }
    const { id, from, take } = state;
    const url = `${ORIGIN}/api/aeon/restore/${id}/part?from=${from}`;
    const response = await base.handle(new Request(url, { method: 'POST', headers, body: file.slice(from, from + take) }));
    if (!response.ok) throw new Error(`backup slice: ${response.status}`);
    state = await response.json();
    examples[path('part')] = { request: { '…': `從第 ${from} 個位元組開始的原始檔案內容` }, response: state };
  }
  if (state.stage !== 'ready') throw new Error('backup not ready');
  state = await admin(path('finish'), [state.id], { replace: true, seen: state.seen });
  do { state = await advance(); } while (state.stage === 'tidy');
  if (state.stage !== 'done') throw new Error('backup did not finish');
}

async function tellSpaces(base, { admin, examples }) {
  const { space } = await admin('POST /api/spaces', [], { name: '購物研究' });
  await admin('GET /api/spaces');
  await admin('PATCH /api/spaces/:id', [space.id], { name: '電商研究' });
  const headers = { origin: ORIGIN, 'x-aeon': '1', 'x-aeon-space': space.id };
  async function record(method, suffix = '', body) {
    const path = '/api/space-people' + suffix;
    const response = await base.handle(new Request(ORIGIN + path, { method, headers, body: JSON.stringify(body) }));
    if (!response.ok) throw new Error(path + ' failed');
    examples[method + ' ' + path] = { request: body, response: await response.json() };
  }
  await record('POST', '', { kind: 'blank', count: 2 });
  await record('GET');
  await record('GET', '/daily');
}

async function tellExperiment({ admin }, resident) {
  const { corpus } = await admin('POST /api/corpora', [], { name: '工具介紹', documents: [{ title: '說明', text: '請比較所需步驟。' }] });
  await admin('GET /api/corpora');
  await admin('GET /api/corpora/:id', [corpus.id]);
  await admin('GET /api/residents/:id/ledger', [resident]);
  const groups = ['甲', '乙'].map((name) => ({ name, residents: [resident], exposed: name === '甲' }));
  const { experiment } = await admin('POST /api/experiments', [], {
    name: '教材影響', template: 'tool_choice', design: 'isolated', groups, corpus_id: corpus.id, seed: 47, max_rounds: 1,
  });
  await admin('GET /api/experiments');
  await admin('GET /api/experiments/:id', [experiment.id]);
}

async function tellLibrary({ admin }) {
  const { book } = await admin('POST /api/library', [], { title: '看書名頁', text: '先找出作者和譯者。' });
  await admin('GET /api/library');
  await admin('GET /api/library/:id', [book.id]);
  await admin('POST /api/library/:id/archive', [book.id], {});
}

async function tellExploration({ admin }, resident) {
  const request = { resident_ids: [resident], minutes: 240, grant: 4, step_limit: 4, parallelism: 1, web_limit: 2, search: true, search_scope: 'web', reading_hint: '同一本書有幾種譯本？', social: false, compute: true };
  const visit = await admin('POST /api/explorations', [], request);
  visit.code = '<已隱去>';
  const params = [visit.session.id];
  const renewed = await admin('POST /api/explorations/:id/renew', params, {});
  renewed.code = '<已隱去>';
  await admin('GET /api/explorations');
  await admin('POST /api/explorations/:id/wrap', params, {});
  await admin('POST /api/explorations/:id/stop', params, {});
  await admin('GET /api/explorations/:id', params);
}

async function collectExamples() {
  const base = openBase();
  try {
    const story = recorder(base);
    const [first, second] = await tellResidents(story);
    const key = await tellHarbor(story, [first, second]);
    await tellFreeform(base, story, [first, second]);
    await tellAssignments(story, first);
    const { resident } = (await base.must('POST', '/api/residents', { name: '阿退', persona: '準備退休。' }));
    await tellAeon(story, { key, resident: resident.id });
    await tellLife(base, story, first);
    await tellCopies(base, story);
    await tellRestore(base, story);
    await tellSpaces(base, story);
    await tellExploration(story, first);
    await tellLibrary(story);
    await tellExperiment(story, first);
    return { ...story.examples, ...(await tellSignIn()) };
  } finally {
    base.store.close();
  }
}

// World commands all answer with the full world; one complete example is enough.
function shortWorld({ people, tasks, rulings, board, world: { status, round, round_status: roundStatus, pause_reason: reason }, ...rest }) {
  const more = `另有 people（${people.length}）、tasks（${tasks.length}）、rulings（${rulings.length}）、board（${Object.keys(board).length} 個部分）與 world 的其他欄位`;
  return { ...rest, world: { status, round, round_status: roundStatus, pause_reason: reason }, '…': more };
}

function describeRoute([method, pattern], examples) {
  const route = `${method} ${pattern}`;
  if (!NOTES[route] || !examples[route]) throw new Error(`${route} has no description or example`);
  const { request } = examples[route];
  const response = NOTES[route].endsWith(WORLD_ANSWER) ? shortWorld(examples[route].response) : examples[route].response;
  return [`### ${route}`, NOTES[route], ...(request ? ['請求：', block(request)] : []), '回應：', block(response)].join('\n\n');
}

export async function renderApiDocs() {
  const examples = await collectExamples();
  const list = (routes) => routes.map((route) => describeRoute(route, examples));
  return `${[INTRO.trim(), '## 管理員 API', ...list(ADMIN_ROUTES), '## AI 端 API', ...list(AGENT_ROUTES)].join('\n\n')}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL('../docs/api.md', import.meta.url), await renderApiDocs());
  console.log('已更新 docs/api.md');
}
