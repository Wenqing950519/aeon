# 怎麼測試

寫給修改紀元的人：改完要跑什麼、每一項在檢查什麼、還有什麼沒有測過。每一輪怎麼找問題、怎麼判定修好了，寫在 [review/README.md](../review/README.md)。

全部的測試都用暫存或記憶體裡的資料，不需要正式站的密碼或真正的 AI 服務，也不會碰到你平常用的紀元。

## 每次都要跑的三組

GitHub Actions 把 D1 測試交給兩台獨立的 Windows 執行機，各跑一半檔案，與 SQLite、連接工具及打包檢查同時進行。兩組 D1 和 verify 都必須通過。新增測試檔沿用下方指令的命名規則，若改動 `test:cloud` 的參數，也要同步更新 `.github/workflows/ci.yml`。

```powershell
npm.cmd install
npm.cmd test
npm.cmd run test:cloud
npm.cmd run test:kit
```

| 指令 | 檢查什麼 | 另外需要 |
|---|---|---|
| `npm.cmd test` | 先跑程式品質檢查，再跑伺服器、資料庫和畫面邏輯的測試 | |
| `npm.cmd run test:cloud` | 同一批測試改用線上那種資料庫（D1）在自己的電腦上重跑一次，再測打包好的線上版：登入、MCP、備份搬移。不會部署 | |
| `npm.cmd run test:kit` | 給 AI 用的命令列工具和代跑程式：領任務、交回、格式錯誤、重試 | Python 3.9 以上 |

只跑一個檔案：`node --test test/life.test.mjs`。專案放在很深的資料夾時（整個路徑超過 89 個字），`test:cloud` 在 Windows 上可能因為路徑太長而失敗，換到短一點的位置再跑。

改了 API 或 `scripts/api-docs.mjs` 之後執行 `npm.cmd run docs:api`，忘記的話 `npm.cmd test` 會說。

## 改到相關的地方才要跑

| 指令 | 檢查什麼 |
|---|---|
| `npm.cmd run test:handoff` | 兩個獨立的紀元之間搬移備份：經歷有沒有接上、舊鑰匙有沒有失效、三組比較的副本有沒有互相影響 |
| `npm.cmd run test:parallel` | 代跑程式同時替好幾位居民做選擇時，人數和步數有沒有超過 |
| `npm.cmd run test:soak` | 48 位居民各走 24 步，中途換三次空的資料庫，再逐人核對順序。用固定規則代替 AI |
| `npm.cmd run test:pages` | 用瀏覽器打開每一頁，換七種大小、深淺兩種顏色，只用鍵盤走一遍，每個按鈕按一次。加上頁面的名字就只看那幾頁 |
| `npm.cmd run test:connect` | 用瀏覽器走過「讓 AI 連進來」，從表單到清單，滑鼠和只用鍵盤各一次 |
| `npm.cmd run test:designs` | 用瀏覽器走過批次匯入 |
| `node scripts/review.mjs crash` | 一再把寫到一半的紀元直接結束掉，再檢查確認過的資料是不是都還在 |
| `node scripts/review.mjs upgrade` | 用最早那一版真正的程式做出一份資料，更新、退回、再更新，逐筆比對。本機和線上兩種資料庫各走一次 |
| `node scripts/review.mjs pair` | 兩個紀元同時寫同一份資料，再看確認過的有沒有少 |
| `node scripts/review.mjs scale` | 十萬筆紀錄時，每一頁要等多久、資料有多大 |
| `node scripts/review.mjs crowd` | 一個世界裡最多 50 個 AI 同時交回，看最後一個要等多久、有沒有人被拒絕 |
| `node scripts/review.mjs keyboard` | 頁面一直在更新時，只用鍵盤把幾件工作做完 |
| `node scripts/review.mjs largest` | 讓一個世界長到最大（144 位居民、1000 回合），再把記憶體限制成線上那麼多，看每一頁要的資料是不是都拿得到 |

前兩項需要 Python 3.9 以上。用到瀏覽器的另外需要 Playwright 和它的精簡版瀏覽器。測試只用這一種：沒有視窗，也不動用顯示卡。畫面存在 `test-results/`。

```powershell
python -m pip install playwright
python -m playwright install --only-shell chromium
```

另外有 `test:ui`（居民的活動）、`test:eras`（紀元和名單）、`test:chat`（用聊天 AI 貼一次）、`test:district`（好幾位居民一起活動）和 `test:world`（很大的世界），也是用瀏覽器走一遍那幾頁。

## 想找某件事是哪裡在檢查

| 主題 | 檔案（都在 `test/`） |
|---|---|
| 居民的活動、步數、中斷後接續 | `life`、`life-paste`、`life-scope`、`life-learning`、`life-scale`、`life-pages`、`explorer`、`district`、`growth` |
| 連線、一次性代碼、有沒有 AI 會來做 | `key-codes`、`invite`、`agent`、`guards`、`helpers-near`、`connect-words`、`connect-page`、`mcp`、`mcp-kit`、`recipes` |
| 世界、範本、世界的結果 | `worlds`、`templates`、`world-pages`、`world-rounds`、`world-report`、`parallelism`、`designs`、`design-brief` |
| 很多居民、名單 | `people-list`、`eras`、`large-draft`、`large-rounds`、`large-templates` |
| 任務和貼回來的回答 | `queue`、`task-pages`、`paste`、`paste-page`、`paste-steps`、`paste-report`、`text-code`、`round-paste`、`tidy`、`given`、`pieces` |
| 記憶與心得、示範資料 | `memory`、`lessons`、`residents`、`life-learning`、`demo`、`demo-work` |
| 樣本、研究副本、比較 | `lab` |
| 備份、升級、紀錄檔、磁碟滿了 | `backup`、`restore`、`copies`、`life-upgrade`、`record`、`storage` |
| 登入、網址、啟動、部署 | `admin-auth`、`http`、`body`、`address`、`start`、`deploy`、`deploy-run`、`worker.cloud` |
| 清單、活動紀錄、自動更新、警示 | `lists`、`activity-when`、`views`、`feeds`、`alerts`、`alert-lists`、`d1-batch` |
| 群島觀測站 | `islands-*` |
| 首頁、每一頁共同的要求 | `app`、`home`、`news`、`frame`、`live-parts`、`colours`、`chart-words`、`forms`、`page-check`、`every-button`、`first-day` |
| 說明文件 | `documents` |

每個檔名後面接 `.test.mjs`。`every-button` 不用瀏覽器，把每一頁的按鈕都按過、每張表單都送出一次；`first-day` 只靠畫面上有的東西，從空的紀元走到第一個世界。港口市集和採購任務另外和前一代系統錄下的結果逐筆比對，資料在 `test/fixtures/`。

## 還沒有測過的

- 真正付費的模型服務，以及不同模型是否能穩定延續同一位居民的行為。測試裡的模型都是照固定規則回答的假模型，它們的數字不能當成 AI 的成效。
- 真正的公開網頁讀取。
- 部署到線上之後的情形，見[部署說明](deploy.md)的最後一節。
- 雲端上的 AI 對話，見[接入說明](connect.md)的最後一節。
