// Writes docs/api.md: npm run docs:api
// Every example is a real answer from an in-memory AEON with a fixed clock and fixed IDs, so the
// file only changes when the API does. Edit the texts here, not in docs/api.md.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ADMIN_ROUTES } from '../src/http/admin.mjs';
import { AGENT_ROUTES } from '../src/http/agent.mjs';
import { openBase } from '../test/helpers.mjs';
import { PASSWORD, SECRETS, openPublicBase } from '../test/public-helpers.mjs';

const INTRO = `# AEON｜紀元 API

這份文件由 \`npm run docs:api\` 產生，範例都是程式實際的回應。說明文字寫在 \`scripts/api-docs.mjs\`，請改那裡再重新產生，不要直接改這份檔案。

範例為了好讀做了刪減：清單只留第一項並以 \`"… 另有 n 項"\` 標示，長文字以 \`…\` 結尾。其餘欄位完整。

## 共通規則

- 兩套介面都用 JSON，欄位名稱用 snake_case。時間是 UTC 的 ISO 8601 字串。
- 管理員 API 在 \`/api/\`。除了 GET 以外，都要帶同源的 \`Origin\` 和標頭 \`X-Aeon: 1\`；帶 \`Authorization\` 的請求一律拒絕。沒有內文時可以不送。
- 在自己的電腦上使用不需要登入。放在公開網址時，管理員 API 都要先登入，沒登入會回 401 和 \`sign_in_needed\`；只有 \`GET /api/admin/session\`、\`POST /api/admin/setup\`、\`POST /api/admin/login\` 例外。登入狀態放在瀏覽器的 \`__Host-aeon_admin\` cookie，有效 7 天（在自己的電腦上用 http 試登入時，名稱是 \`aeon_admin\`）。
- 公開網址只接受 https。用 http 打開頁面會轉到 https；用 http 呼叫 \`/api/\`、\`/agent/\`、\`/mcp\`、\`/kit/\` 會回 403 和 \`https_needed\`，不會轉址。
- 放在公開網址時，密碼或設定碼輸入錯誤，同一個來源 15 分鐘內最多 5 次、同一段 IPv6 網路（/48）20 次、全部來源合計 300 次，之後回 429 和 \`too_many_tries\`。AI 端沒有帶有效鑰匙的請求，不論回應是什麼，同一個來源每分鐘最多 30 次，之後回 429 和 \`rate_limited\`。
- 管理員 API 的錯誤是 \`{ "error": { "code", "message" } }\`，\`message\` 是可以直接顯示的中文。
- AI 端 API 在 \`/agent/v1/\`，帶 \`Authorization: Bearer 鑰匙\`。每個回應都有 \`next_steps\`；錯誤是 \`{ "error": { "code", "message", "fix" }, "next_steps" }\`，全部是英文。
- 任何 AI 端 POST 都可以帶 \`client\` 和 \`model\` 兩個自報的字串。沒帶就記成 null，畫面上顯示「未知」。
- 一般請求上限 256 KB，\`/api/verify\` 與 \`/api/aeon/import\` 上限 64 MB。
- 程式內部用 \`seat\`（\`s01\`、\`s02\`…）代表居民在某個世界裡的位置。管理員 API 裡，凡是出現這種代號的地方都查得到名字：每個世界、任務與活動紀錄回應都附 \`people\`（代號對居民），活動紀錄另有 \`to_name\`。首頁的 \`recent_events\` 用同一份回應裡 \`worlds[].people\` 對照。給 AI 的 \`view\` 也附 \`people\` 清單。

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
| \`via\` | \`ai\` 連線的 AI、\`paste\` 手動轉貼、\`script\` 示範代打（不是 AI）、\`admin\` 管理員 |
| \`alert.severity\` | \`info\` 提醒、\`warn\` 注意、\`critical\` 嚴重 |
| \`alert.rule\` | \`GET /api/rules\` 列出的規則，加上 \`ai_report\`（AI 回報）、\`host_flag\`（主持人提醒）與 \`text_cut\`（內容太長，後面的部分沒有檢查），這三項不能關閉 |
| \`key.scope.type\` | \`all\` 全部都能做、\`world\` 某個世界（含主持任務）、\`resident\` 某位居民、\`host\` 主持任務、\`assignment\` 交辦任務 |
| \`key.status\` | \`active\`、\`expired\`、\`revoked\` |
| \`attention[].kind\` | \`alert\`、\`pending_lesson\`、\`memory_full\`、\`memory_tidy\`（整理好的記憶等管理員看過，另附 \`task_id\`、\`resident_id\`、\`resident_name\`；更新記憶或取消那件任務後就會消失）、\`world_draft\`、\`world_paused\`、\`world_limit\`、\`world_ready\`、\`world_host\`、\`world_idle\` |

### 活動紀錄的種類

世界的活動紀錄（\`GET /api/worlds/:id/events\`）：

| kind | 意思 | data 重點 |
|---|---|---|
| \`world_created\` | 建立世界 | settings、limits、seats |
| \`world_started\`、\`world_finished\` | 開始、結束 | reason：\`complete\` 全部做完、\`admin\` 管理員結束 |
| \`world_paused\`、\`world_resumed\` | 暫停、恢復 | reason；limits |
| \`round_opened\` | 開新回合 | awake；woken：\`sleep\` 跳到最近的提醒、\`idle\` 叫醒所有人 |
| \`decision\` | 一位居民的決定 | resident_id、action、via、client、model、memory_version；forced 表示被略過 |
| \`step\` | 採購任務的一步 | 同上，另有 step、observation、done |
| \`action_refused\` | 動作被退回 | reason（給 AI 的英文）、reason_zh |
| \`host_needed\`、\`ruling\` | 等主持人、主持人的決定 | ruling、via、same_key_as_residents |
| \`market_cleared\` | 港口市集這回合的成交 | supply、demand、filled、priority |
| \`round_settled\` | 回合結算 | results（每位居民的結果）、forced |
| \`limit_reached\` | 回合數用完 | max_rounds |
| \`lease_expired\` | 任務逾時，回到佇列 | title、expiries |
| \`alert_raised\`、\`alert_acked\` | 警示出現、確認 | rule、severity、summary |
| \`script_called\` | 管理員請示範代打跑一回合 | |

紀元的活動紀錄（\`GET /api/aeon/events\`）：\`resident_created\`、\`resident_changed\`、\`resident_retired\`、\`memory_edit\`、\`memory_restore\`、\`memory_reset\`、\`lesson_proposed\`、\`lesson_approved\`、\`lesson_rejected\`、\`assignment_created\`、\`assignment_reported\`、\`assignment_cancelled\`、\`key_created\`、\`key_revoked\`、\`settings_changed\`、\`rules_changed\`、\`aeon_paused\`、\`aeon_resumed\`、\`demo_seeded\`、\`demo_cleared\`、\`backup_imported\`，放在公開網址時另有 \`admin_set_up\` 第一次設定、\`admin_signed_in\` 登入、\`admin_signed_out\` 登出、\`admin_password_changed\` 換密碼（data 只有 \`address\`，來源位址的前兩段）和 \`admin_tries_blocked\` 錯誤次數用完（另有 \`everyone\`，true 表示所有來源都先擋下），以及沒有對應世界的 \`lease_expired\`、\`alert_raised\`、\`alert_acked\`。
`;

const WORLD_ANSWER = '回應和 `GET /api/worlds/:id` 相同，另加 `world_id`。';

const NOTES = {
  'GET /api/admin/session': '要顯示哪個畫面。不用登入就能讀。`mode` 是 `local`（自己的電腦，永遠算已登入）或 `public`（公開網址）。`setup_needed` 是 true 時顯示第一次設定，否則 `signed_in` 是 false 時顯示登入。',
  'POST /api/admin/setup': '第一次設定，只有公開網址有。`code` 是部署時產生的設定碼，`password` 是 12 到 200 個字。成功後直接登入。拒絕的 `code`：`password_length`（422）、`wrong_code`（403）、`too_many_tries`（429）；已經設定過一律回 `setup_done`（409）。',
  'POST /api/admin/login': '登入，只有公開網址有。拒絕的 `code`：`wrong_password`（403）、`too_many_tries`（429）、還沒設定時是 `setup_needed`（409）。',
  'POST /api/admin/logout': '登出，只有公開網址有。所有裝置都會一起登出。',
  'POST /api/admin/password': '換密碼，只有公開網址有。`current` 是目前的密碼，`next` 是新密碼。其他裝置會登出，這個瀏覽器保持登入。拒絕的 `code`：`password_length`（422）、`wrong_password`（403）、`too_many_tries`（429）。',

  'GET /api/overview': '首頁需要的全部資料。`attention` 已照嚴重程度排好，每項有可以直接顯示的 `text` 和要跳去的 `target_type`、`target_id`。',
  'GET /api/residents': '居民清單，附 `tasks_done`、`memory_count`、`pending_lessons`，以及參加過的 `worlds`（id 與名字）。',
  'POST /api/residents': '必填 `name`（40 字）、`persona`（2000 字）。選填 `core`：`role`、`values`、`boundaries` 各 500 字；`color`；`auto_approve`。',
  'GET /api/residents/:id': '一位居民的全部資料。`track_record` 從活動紀錄算出來。`versions` 由新到舊。',
  'PATCH /api/residents/:id': '只送要改的欄位，欄位同建立。',
  'POST /api/residents/:id/retire': '退休。還在沒結束的世界裡時會被拒絕。',
  'POST /api/residents/:id/memory/restore': '還原到某一版，送 `version_id`。會新增一版，不會刪掉中間的版本。',
  'POST /api/residents/:id/memory/reset': '清空記憶。選填 `note`。舊版本都還在。',
  'POST /api/residents/:id/memory/edit': '送完整的新清單 `items`：`text` 必填，`kind`（`lesson`、`skill`、`fact`）與 `importance`（1–10）選填。帶原本的 `id` 會保留來源與日期。整理記憶的交辦任務完成後，把 `task.result.report.memory_items` 送到這裡就是核准。',
  'GET /api/lessons': '所有居民的心得，新的在前，最多 500 條，附居民與世界的名字。可用 `status`（`pending`、`approved`、`rejected`）篩選。',
  'POST /api/lessons/:id/review': '`decision` 是 `approve` 或 `reject`。核准時可以帶改寫後的 `text`。心得預設由管理員審核。居民設成自動通過時，也只有沒被標記（`flags` 是空的）、200 字以內、而且記憶還沒滿的心得會自動通過。標記靠關鍵字判斷，只能減少漏網，不能保證抓到所有想操縱 AI 的句子。',
  'GET /api/templates': '所有範本。用 `config` 產生表單：`type` 是 `integer`、`text` 或 `resident_text`（送 `{ 居民 id: 文字 }`）。',
  'GET /api/worlds': '世界清單，新的在前。',
  'POST /api/worlds': '必填 `name`、`template`、`residents`（居民 id 清單，順序就是代號順序）。選填 `purpose`（預設用範本的 `purpose`）、`guidelines`、`config`、`max_rounds`（1–1000，預設 10）、`mode`（預設 `auto`）、`freeze_memory`、`seed`。建立後是 `draft`，要另外開始。回應同 `GET /api/worlds/:id`。',
  'GET /api/worlds/:id': '一個世界的現況。`people` 是每位居民這回合的狀態。`board` 是範本提供的指標、圖表、表格與故事（`feed`，只有自由世界會有）。港口市集另有 `board.next_to_act`（下一輪要行動的居民）、`board.objects`（附保管人）與 `board.posts`（公告，附回合）；採購任務另有 `board.products`（商品編號對中文名稱）。`rulings` 是自由世界每回合由誰主持：`{ round, via, client, model, same_key_as_residents }`，最後一項是 true 時，表示主持的那把鑰匙同一回合也替居民做了決定，畫面可以加一句說明。',
  'GET /api/worlds/:id/events': '活動紀錄，由舊到新。用 `after`（上次的 `last_seq`）和 `limit`（預設 100，上限 500）往後讀。',
  'POST /api/worlds/:id/start': `開始，並開第一回合。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/open-round': `開下一回合。用在手動模式，或自動模式停在 \`idle\` 時。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/settle': `結算。還有人沒交時會被拒絕並列出名字；帶 \`"force": true\` 就把他們當成略過，並記在活動紀錄。等主持人時不能結算。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/pause': `暫停。選填 \`reason\`。處理中的任務會回到佇列。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/resume': `恢復。回合數用完時，要帶更大的 \`max_rounds\` 才能繼續。這個世界有未確認的嚴重警示時會被拒絕。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/finish': `結束，未完成的任務會取消。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/demo-round': `示範代打（不是 AI）跑完目前這一回合：需要時先開回合，也會代替主持人，手動模式會一併結算。被 AI 領走的任務不會動，數量在 \`still_waiting\`。${WORLD_ANSWER}`,
  'POST /api/worlds/:id/host': `管理員當主持人。\`public\` 必填；\`private\` 用居民 id 當名稱；\`notes\` 是更新後的完整世界筆記；\`flags\` 是提醒清單。${WORLD_ANSWER}`,
  'GET /api/worlds/:id/export': '匯出紀錄檔。整份回應存成檔案即可。',
  'POST /api/verify': '檢查紀錄檔，內文就是整份檔案。`summary` 與每項的 `message` 可以直接顯示。`checks` 的 `id`：`chain` 紀錄相連、`summary` 開頭資料相符、`replay` 重新計算、`origin` 和本紀元的紀錄對照；`status` 是 `passed`、`failed`、`skipped`。',
  'GET /api/tasks': '任務清單，新的在前，最多 200 件，不含 `packet`。可用 `status`、`world`、`kind` 篩選。',
  'POST /api/tasks': '交辦一件任務。必填 `title`、`brief`，選填 `resident_id`、`deliverable`。',
  'GET /api/tasks/:id': '一件任務。`packet` 是 AI 會收到的整份內容（欄位同 `POST /agent/v1/next`）；已完成的任務則是當時做決定前看到的內容，較早的紀錄可能是 null。`held_by` 和 `done_by` 附上對方自報的 `client` 與 `model`；手動轉貼時，`done_by.label` 是使用者填的 AI 名稱。交回的內容在 `result`：交辦任務是 `result.report`，回合任務是 `result.action`，採購任務是 `result.steps`，主持任務是 `result.ruling`。',
  'POST /api/tasks/:id/cancel': '取消交辦任務。已完成的「整理記憶」任務也可以取消，表示不採用整理後的清單。',
  'GET /api/tasks/:id/prompt': '產生一段可以貼給任何聊天 AI 的完整提示，裡面沒有鑰匙。不會占住任務。',
  'POST /api/tasks/:id/paste': '收下貼回的回答。`text` 必填，會自動找出裡面的 JSON，前後有其他文字沒關係，但只能有一個答案。有兩個不同的答案時回 `many_answers`，答案之後（或外圍）還有讀不懂的片段時回 `answer_unreadable`，都是 422，什麼都不會記下；`ai_label` 是使用者填的 AI 名稱。交辦任務也接受一般文字。採購任務的這一步被商店拒絕時，`refused` 是 true，`message` 會說明原因。回答裡可以多帶一項 `lesson`（一句心得）：任務有指定居民時，會照一般心得的規則收下，回應的 `lesson` 是 `{ id, status, flagged }`；沒帶或沒收下時是 null，沒收下的原因在 `lesson_note`，不影響回答本身。`done` 是 false 時，表示這件任務還有下一步，要重新複製提示。被退回時，`message` 可以直接顯示。',
  'GET /api/keys': '鑰匙清單。`hint` 是最後四個字，`last_seen`、`last_client`、`last_model` 是最近一次使用，`tasks_done` 是完成的任務數。',
  'POST /api/keys': '必填 `label`。選填 `client_hint`（自由文字）、`days`（1–365）、`scope`：`{ "type": "all" | "world" | "resident" | "host" | "assignment", "world_id"?, "resident_id"? }`。`secret` 只會出現這一次。',
  'POST /api/keys/:id/revoke': '停用鑰匙，它手上的任務會回到佇列。',
  'GET /api/recipes': '接入說明，鑰匙用佔位文字代替。每份是 `{ surface, title, summary, steps: [{ text, copy? }], note? }`，有 `copy` 的步驟要顯示複製按鈕。',
  'GET /api/alerts': '警示清單，新的在前。可用 `status`（`open`、`acked`）篩選。同一件事重複發生時只會增加 `count`。`resident_name` 是牽涉到的居民，`detail.text` 是可以直接顯示的內容。',
  'POST /api/alerts/:id/ack': '確認警示。選填 `note`。',
  'GET /api/rules': '警示規則。`threshold` 是 null 表示只能開關，否則 `value` 是目前門檻。',
  'POST /api/rules': '只送要改的規則，例如 `{ "rate": { "enabled": true, "value": 90 } }`。',
  'POST /api/aeon/pause': '暫停整個紀元。選填 `reason`。',
  'POST /api/aeon/resume': '恢復。還有未確認的嚴重警示時會被拒絕。',
  'GET /api/aeon/settings': '全部設定。',
  'POST /api/aeon/settings': '只送要改的欄位。',
  'GET /api/aeon/events': '紀元層級的活動紀錄，包含管理員的每次操作。參數同世界的活動紀錄。',
  'POST /api/aeon/seed-demo': '建立示範資料。所有數字都由示範代打跑出來。',
  'POST /api/aeon/clear-demo': '只刪除示範資料。加入了其他世界的示範居民會保留，列在 `kept`。',
  'GET /api/aeon/export': '整個紀元的備份，不含鑰匙，也不含管理員的密碼。',
  'POST /api/aeon/import': '還原備份：`{ "backup": 備份檔內容, "replace": true }`。紀元裡已有資料時，要帶 `replace`，現有資料與鑰匙會全部被取代。管理員的密碼不受影響。還原之前會檢查每個世界的內容，有一個不合規則就整份拒絕，並說出是哪個世界。',
  'GET /api/glossary': '名詞表的 Markdown 原文，讀自 `docs/glossary.md`。',
  'GET /api/guide': '使用說明的 Markdown 原文，讀自 `docs/guide.md`。',

  'GET /agent/v1/status': '我是誰、紀元是否暫停、有幾件任務在等。暫停時也會回答。`paused_worlds` 列出這把鑰匙管得到、但目前暫停的世界。',
  'GET /agent/v1/guide': '給 AI 讀的說明。不需要鑰匙，暫停時也會回答。',
  'POST /agent/v1/next': '領下一件任務；手上有沒交的就回同一件，並重新計算保留時間。沒有任務時 `task` 是 null。回合任務有 `view` 和 `actions`；採購任務另有 `next_step` 和 `history`；主持任務有 `view` 和 `report_format`；交辦任務有 `brief`、`deliverable` 和 `report_format`。',
  'POST /agent/v1/act': '交回回合任務。採購任務每次做一步，`done` 變成 true 才算完成；帶 `step` 可以放心重送。重送相同內容會得到相同回應，`replayed` 是 true。',
  'POST /agent/v1/report': '交回交辦任務（`summary`、`content`、選填 `memory_items`）或主持任務（`public`、`private`、`notes`、`flags`）。',
  'POST /agent/v1/lesson': '替居民提出一條心得。`task_id` 省略時用這把鑰匙最近做過的任務。每件任務最多三條。',
  'POST /agent/v1/release': '放棄手上的任務，還給佇列。`task_id` 可省略。',
  'POST /agent/v1/alert': '回報異常。等級固定是 `warn`，AI 不能靠它停下世界。',
};

function trim(value) {
  if (typeof value === 'string') return value.length > 160 ? `${value.slice(0, 160)}…` : value;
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
    if (!route.includes('/agent/') || !examples[route]) examples[route] = { request, response: body };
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
  const { memory } = await admin('POST /api/residents/:id/memory/edit', [second.id], { items: [{ text: '先看總價再下單。', kind: 'skill', importance: 8 }] });
  await admin('POST /api/residents/:id/memory/reset', [second.id], { note: '重新開始' });
  await admin('POST /api/residents/:id/memory/restore', [second.id], { version_id: memory.id });
  return [first.id, second.id];
}

async function tellHarbor({ admin, agent }, residents) {
  const { world } = await admin('POST /api/worlds', [], { name: '晨間港口', template: 'harbor', residents, max_rounds: 5, mode: 'manual', config: { supply: 1 }, seed: 42 });
  await admin('POST /api/worlds/:id/start', [world.id]);
  const { secret, key } = await admin('POST /api/keys', [], { label: '我的筆電', client_hint: '任何 AI 工具', scope: { type: 'all' }, days: 30 });
  const { task } = await agent(secret, 'next', { client: 'my-tool', model: 'my-model' });
  await agent(secret, 'act', { task_id: task.id, action: { kind: 'buy', quantity: 1 } });
  const { lesson_id: lesson } = await agent(secret, 'lesson', { task_id: task.id, text: '貨少的時候，先買一單位就好。', kind: 'lesson', importance: 6 });
  await admin('GET /api/worlds/:id', [world.id]);
  await agent(secret, 'next');
  await agent(secret, 'status');
  await agent(secret, 'alert', { summary: 'The board looks empty', detail: 'Nobody has posted yet.' });
  await agent(secret, 'release');
  const { tasks } = await admin('GET /api/tasks', [], undefined, '?status=open');
  await admin('GET /api/tasks/:id/prompt', [tasks[0].id]);
  await admin('POST /api/tasks/:id/paste', [tasks[0].id], { text: '我選擇：{"kind":"buy","quantity":1,"lesson":"貨少時先買一單位。"}', ai_label: '手機上的聊天 AI' });
  await admin('POST /api/worlds/:id/settle', [world.id], {});
  await admin('POST /api/worlds/:id/open-round', [world.id]);
  await admin('POST /api/worlds/:id/demo-round', [world.id]);
  await admin('POST /api/worlds/:id/pause', [world.id], { reason: '吃個飯' });
  await admin('POST /api/worlds/:id/resume', [world.id], {});
  await admin('GET /api/worlds/:id/events', [world.id], undefined, '?after=2&limit=3');
  const record = await admin('GET /api/worlds/:id/export', [world.id]);
  await admin('POST /api/verify', [], record);
  await admin('POST /api/lessons/:id/review', [lesson], { decision: 'approve', text: '貨少的時候，先買一單位。', note: '改短' });
  await admin('GET /api/residents/:id', [residents[0]]);
  return key.id;
}

async function tellFreeform(base, { admin }, residents) {
  const { world } = await base.must('POST', '/api/worlds', { name: '停電的車站', template: 'freeform', residents, config: { setting: '深夜的車站突然停電。', roles: { [residents[0]]: '最後一班車的乘客' } }, seed: 43 });
  await base.must('POST', `/api/worlds/${world.id}/start`, {});
  for (const { id } of (await base.must('GET', `/api/tasks?status=open&world=${world.id}`)).tasks) await base.must('POST', `/api/tasks/${id}/paste`, { text: '{"kind":"intent","do":"找手電筒","say":"有人在嗎？"}' });
  await admin('POST /api/worlds/:id/host', [world.id], { public: '角落亮起一道光。', private: { [residents[0]]: '你摸到一支手電筒。' }, notes: '車站停電中。' });
  await admin('POST /api/worlds/:id/finish', [world.id]);
}

async function tellAssignments({ admin, agent }, resident) {
  const { task } = await admin('POST /api/tasks', [], { title: '整理市集規則', brief: '用三句話說明港口市集怎麼玩。', resident_id: resident });
  const { secret } = await admin('POST /api/keys', [], { label: '研究用', scope: { type: 'assignment' } });
  await agent(secret, 'next', { client: 'my-tool', model: 'my-model' });
  await agent(secret, 'report', { task_id: task.id, report: { summary: '每回合供貨有限，大家輪流有優先權。', content: '完整說明。' } });
  await admin('GET /api/tasks/:id', [task.id]);
  const { task: second } = await admin('POST /api/tasks', [], { title: '整理市集規則', brief: '用三句話說明港口市集怎麼玩。', resident_id: resident });
  await admin('POST /api/tasks/:id/cancel', [second.id]);
}

async function tellAeon({ admin, agent }, { key, resident }) {
  await admin('GET /api/lessons', [], undefined, '?status=approved');
  for (const route of ['GET /api/residents', 'GET /api/templates', 'GET /api/worlds', 'GET /api/recipes', 'GET /api/keys', 'GET /api/rules', 'GET /api/aeon/settings', 'GET /api/overview', 'GET /api/glossary', 'GET /api/guide']) await admin(route);
  await admin('GET /api/tasks', [], undefined, '?kind=assignment');
  await admin('GET /api/aeon/events', [], undefined, '?limit=2');
  const { alerts } = await admin('GET /api/alerts', [], undefined, '?status=open');
  await admin('POST /api/alerts/:id/ack', [alerts[0].id], { note: '看過了，沒問題' });
  await admin('POST /api/rules', [], { rate: { enabled: true, value: 90 } });
  await admin('POST /api/aeon/settings', [], { name: '小港', lease_minutes: 30 });
  await admin('POST /api/aeon/pause', [], { reason: '晚上休息' });
  await admin('POST /api/aeon/resume');
  await admin('POST /api/keys/:id/revoke', [key]);
  await admin('POST /api/residents/:id/retire', [resident]);
  await agent('', 'guide');
  const backup = await admin('GET /api/aeon/export');
  await admin('POST /api/aeon/import', [], { backup, replace: true });
  await admin('POST /api/aeon/seed-demo');
  await admin('POST /api/aeon/clear-demo');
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
