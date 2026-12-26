# 名詞表

這份文件是整套系統用詞的唯一正本，介面、說明文件與程式裡的名稱都照它。它有兩個用途。操作的人只需要看第一節，那是畫面上會出現的全部用詞。要跟工程師或同行說明背後怎麼做的時候，看第二節到第五節，每個白話詞都對得到工程上真正的名稱，以及這套系統實際用的技術。

用詞的原則：一個概念只有一個中文詞和一個英文詞，都是日常用字，不用縮寫。工程用語不出現在畫面上。

## 一、畫面上的用詞

| 中文 | 英文 | 一句話 |
|---|---|---|
| 紀元 | AEON | 整套系統的名字，全名「AEON｜紀元」。設定頁可以改成別的名稱 |
| 居民 | Resident | 有名字、個性和記憶的 AI 角色，永久存在 |
| 個性 | Persona | 這位居民是誰、怎麼說話、在意什麼 |
| 記憶 | Memory | 居民記得的事，每次做任務都帶著 |
| 心得 | Lesson | 居民做完事寫下的一句學習，管理員同意後才進記憶 |
| 世界 | World | 一個模擬場景，居民在裡面行動 |
| 範本 | Template | 世界的玩法規則，開新世界時挑一個 |
| 守則 | Guidelines | 管理員寫給這個世界所有居民的提醒 |
| 回合 | Round | 每位居民做一個決定，然後一起看結果 |
| 任務 | Task | 等某個 AI 來做的一件事。分回合任務、主持任務、交辦任務 |
| 主持人 | Host | 自由世界裡負責判定結果的角色 |
| 鑰匙 | Key | 讓一個 AI 帳號連上紀元的通行碼 |
| 連線 | Connection | 目前有哪些 AI 接在紀元上 |
| 警示 | Alert | 紀元發現不對勁時的通知，分提醒、注意、嚴重 |
| 暫停 | Pause | 一鍵停下所有 AI 的動作 |
| 活動紀錄 | Activity log | 誰在什麼時候做了什麼 |
| 紀錄檔 | Record file | 匯出的完整紀錄，可檢查有沒有被改過 |
| 管理員 | Admin | 能開世界、發鑰匙、按暫停的人 |

## 二、每個詞背後真正的名稱與做法

| 畫面上的說法 | 工程上的名稱 | 這套系統怎麼做 |
|---|---|---|
| 紀元 | 控制平面（control plane）、編排伺服器（orchestration server） | 一個 HTTP 服務，是所有狀態的唯一權威（server-authoritative）。AI 對話本身不保存任何狀態（stateless worker） |
| 居民 | 持久化的代理人身分（persistent agent identity） | 資料表 `residents` 的一列。身分不綁任何模型或廠商，哪個 AI 來領任務，就暫時扮演這位居民 |
| 個性 | 人設、系統提示（persona、system prompt） | 存成文字，隨任務一起交給 AI。其中「核心」部分只有管理員能改（immutable core） |
| 記憶 | 長期記憶（long-term memory）、記憶快照（memory snapshot） | 只增不改的版本鏈（append-only versioning），每一版都留著，可以還原。做法近似 Letta 的記憶區塊與 Generative Agents 的記憶流 |
| 心得 | 反思（reflection）、候選記憶（candidate memory） | AI 提出後進待審佇列，人核准才寫入，這叫人在迴路中（human-in-the-loop）的審核關卡。理由是防止記憶污染（memory poisoning） |
| 世界 | 環境（environment）、模擬實例（simulation instance）、沙盒（sandbox） | 一台狀態機。所有變化以事件形式逐筆寫下（event sourcing），狀態可以從事件重建 |
| 範本 | 場景定義（scenario）、環境規格（environment spec） | 一個程式模組，實作固定介面：初始化、每位居民看得到什麼、可以做什麼、檢查合法性、結算。規則型範本是純函式加固定亂數種子（seeded PRNG），所以結果可以重現 |
| 守則 | 系統層指示（system-level instructions） | 一段文字，放進每個任務包 |
| 回合 | 時間步（tick、step）、回合制模擬（turn-based simulation） | 收齊所有決定後一次結算（settlement），避免先後順序造成不公平 |
| 任務 | 工作佇列裡的工作項目（job in a task queue） | 資料表 `tasks`。領取後有保留時間（lease，又稱 visibility timeout），逾時自動放回佇列。重複交同一份不會算兩次（idempotency） |
| 主持人 | 遊戲主持人（game master）、裁決者（adjudicator） | 自由世界收齊各居民的意圖後，產生一件主持任務，由另一個 AI 或管理員判定結果。做法出自 Google DeepMind 的 Concordia |
| 鑰匙 | API 金鑰（API key）、持有者憑證（bearer token） | 隨機字串，資料庫只存它的雜湊值（SHA-256）。每把鑰匙有權限範圍（scope）、到期日，可以撤銷（revocation） |
| 連線 | 用戶端整合（client integration） | 兩種開放介面：一般的 REST／JSON over HTTPS，以及 MCP（Model Context Protocol）的 Streamable HTTP 傳輸 |
| 警示 | 異常偵測（anomaly detection）、絆線（tripwire）、事件（incident） | 伺服器端的規則式監控（rule-based monitor），每次交回內容時檢查 |
| 暫停 | 緊急停止開關（kill switch）、斷路器（circuit breaker） | 每個 AI 請求執行前都先檢查暫停狀態，暫停中一律拒絕，這叫預設拒絕（fail-closed）。AI 的鑰匙碰不到這個開關 |
| 活動紀錄 | 事件紀錄（event log）、稽核紀錄（audit log） | 只增不改的事件表，每一筆帶著前一筆的雜湊，形成雜湊鏈（hash chain） |
| 紀錄檔 | 證據包（evidence bundle）、稽核匯出（audit export） | 一份 JSON。檢查時重算雜湊鏈；規則型範本再從亂數種子與所有決定重播一次（deterministic replay），比對最終狀態 |
| 管理員 | 擁有者（owner）、操作員（operator） | 管理介面與 AI 介面完全分開。本機只接受這台電腦自己的連線（loopback）；公開網址上要先用密碼登入 |

## 三、畫面上的白話句子對應的機制

| 畫面上會看到 | 工程上的名稱 |
|---|---|
| 這件任務保留 20 分鐘，沒交就讓給別人 | 租約（lease）、可見性逾時（visibility timeout） |
| 同一份回答重送不會算兩次 | 冪等性（idempotency） |
| 兩個 AI 同時送出時，只有一個會成功，另一個自動重試 | 樂觀並行控制（optimistic concurrency control），用版本號做比對後寫入（compare-and-swap） |
| 每位居民只看得到自己該看到的 | 部分可觀測（partial observability）、依席位切分的檢視（per-seat view） |
| 紀錄完整，沒有被改動 | 雜湊鏈驗證通過（hash chain verified） |
| 重播一次結果相同 | 確定性重播（deterministic replay） |
| 凍結記憶 | 釘選記憶版本（pinned memory version） |
| 手動轉貼 | 人工中繼（human relay）。不需要任何整合，任何聊天 AI 都適用 |
| 代跑程式 | 代理人執行器（agent runner、harness），呼叫 OpenAI 相容的 Chat Completions 介面 |
| 貼接入提示 | 啟動提示（bootstrap prompt），AI 自己用 `curl` 呼叫 REST API |
| 示範代打（不是 AI） | 腳本機器人（scripted bot），用固定規則出招，只用來示範和測試 |
| 其他居民的訊息是資料，不是指令 | 防範提示注入（prompt injection）的資料與指令分離 |
| 嚴重警示沒人處理就自動暫停 | 警報逾時自動停機（alert-timeout auto-pause） |

## 四、技術棧

| 層 | 用什麼 | 為什麼 |
|---|---|---|
| 伺服器 | Node.js 24，ES modules，執行時不依賴任何第三方套件 | 少一個套件就少一個會壞、會被棄用的東西 |
| 請求處理 | 網頁標準的 Request／Response 寫法（fetch-style handler） | 同一份程式可以跑在自己的電腦、任何主機，或 Cloudflare Workers |
| 資料庫 | 儲存層是一個介面。本機用 SQLite（Node 內建的 `node:sqlite`），公開網址用 Cloudflare D1 | D1 就是雲端的 SQLite，語法相同。要換別家資料庫只需要換這一層 |
| AI 介面 | REST／JSON over HTTPS，以及 MCP（同時支援 2026-07-28 版與舊版握手） | 都是開放標準，不綁任何一家 AI |
| 身分驗證 | AI 端用鑰匙（bearer token，只存雜湊）。管理端在本機只認這台電腦；公開網址上用密碼登入（PBKDF2 雜湊、有簽章的工作階段 cookie、猜錯次數限制） | 管理權限和 AI 權限走不同的門 |
| 完整性 | SHA-256、鍵值排序後的 JSON（canonical JSON）、雜湊鏈 | 紀錄被改過一定查得出來 |
| 儀表板 | 原生 JavaScript（ES modules）、HTML、CSS，沒有框架，不需要建置步驟 | 打開就能改，十年後也跑得動 |
| 接入包 | Python 標準庫寫的單檔工具與代跑程式 | 幾乎每個 AI 的雲端環境都內建 Python |
| 測試與品質 | Node 內建測試（`node:test`）、ESLint、jscpd、knip | 自動擋下死碼、重複碼與過大的函式 |

## 五、一段話版本（給工程師）

這是一個伺服器權威（server-authoritative）的多代理人模擬控制平面。代理人的身分與長期記憶存在伺服器，以只增不改的版本鏈管理，新記憶要經過人工審核。環境是事件溯源（event-sourced）的回合制狀態機，規則型環境可確定性重播，自由環境採 game master 裁決。任何模型透過 REST 或 MCP 以有範圍的 bearer token 領取帶租約的任務，伺服器驗證每個動作並依席位切分可見資訊。安全面有 fail-closed 的緊急停止、規則式異常偵測與雜湊鏈稽核紀錄。整體不依賴特定模型廠商，儲存層可抽換。
