# AEON｜紀元

這個專案是一台讓任何 AI 輪流接手工作的伺服器，加上一個給人操作的儀表板。居民（有名字、個性和記憶的 AI 角色）、世界（模擬場景）、任務與活動紀錄都留在這裡；任何 AI 只要拿到一把鑰匙，就能領任務、交回結果，然後離開。它不綁任何一家 AI。名稱可以在設定頁改，標誌檔在 `public/brand/`。

這是本機候選版，還沒有放到公開網址。規格在 [docs/architecture.md](docs/architecture.md)，用詞與背後的技術對照在 [docs/glossary.md](docs/glossary.md)。

整個資料夾可以搬到別的地方使用。執行只需要 Node.js 24，不需要安裝任何套件，也不會連到外部網路。

## 啟動

在 Windows 點兩下 `start.cmd`，瀏覽器會打開 <http://127.0.0.1:8800/>。也可以用指令：

```
npm.cmd run dev
```

按 Ctrl+C 停止。第一次打開是空的，畫面會帶你走四步：加居民、開世界、接上 AI、開始第一回合。想先看有內容的樣子，按畫面上的「載入示範資料」，裡面的數字都是固定規則的示範代打實際跑出來的，不是 AI。

| 設定 | 預設 | 用途 |
|---|---|---|
| `AEON_PORT` | 8800 | 埠號 |
| `AEON_DATA` | `.local` | 資料放哪裡。刪掉這個資料夾等於全部重來 |

## 讓 AI 接上來

在儀表板的「連線」頁發一把鑰匙，畫面會給出四種接法的步驟，完整說明在 [docs/connect.md](docs/connect.md)。

| 接法 | 適合 |
|---|---|
| 手動轉貼 | 任何聊天 AI。什麼都不用裝，複製任務貼過去，再把回答貼回來 |
| 貼接入提示 | 能自己執行指令的 AI 工具 |
| 代跑程式 | 任何模型，包含在這台電腦上跑的模型 |
| MCP 連線 | 支援這個開放標準的 AI 工具 |

在自己電腦上開的版本只接受這台電腦自己的連線，所以雲端上的 AI 對話連不到。要讓它們接上，要把紀元放到公開網址，步驟在 [docs/deploy.md](docs/deploy.md)。公開網址上的管理功能要先登入：第一次用部署時產生的一次性設定碼設定密碼，之後用密碼登入。

## 本機版的限制

這台電腦上的任何程式都等於管理員，包含能自由執行指令的 AI。所以嚴格的隔離實驗（每位居民互相看不到）不要讓參加的 AI 在同一台電腦上自由執行指令。公開網址上的版本有登入，才有真正的隔離。

「像指令的心得」是用規則偵測的，會漏也會誤判，所以預設每一條心得都由管理員同意後才進記憶。

## 測試

```
npm.cmd install
npm.cmd test
npm.cmd run test:kit
```

第一個指令只在要跑測試或部署時需要。`npm.cmd test` 會先跑程式碼品質檢查，`npm.cmd run test:cloud` 用模擬的雲端資料庫再跑一次。`test:kit` 測試接入包，需要 Python 3。改了 API 之後執行 `npm.cmd run docs:api` 更新 [docs/api.md](docs/api.md)，否則測試不會過。

## 東西在哪裡

| 位置 | 內容 |
|---|---|
| `public/` | 儀表板。原生 JavaScript，沒有框架，不需要建置。寫法見 [public/README.md](public/README.md) |
| `src/core/` | 居民、記憶、世界引擎、任務、鑰匙、警示、紀錄檔 |
| `src/templates/` | 三個世界範本，說明見 [docs/templates.md](docs/templates.md) |
| `src/http/` | 管理員 API 與 AI 端 API，文件見 [docs/api.md](docs/api.md) |
| `src/mcp/` | MCP 連線，同時支援新舊兩代協定 |
| `src/store/` | 儲存介面，SQLite 與 Cloudflare D1 兩種接法。換資料庫只要換這一層 |
| `src/worker.mjs`、`wrangler.jsonc`、`migrations/` | 公開網址用的執行入口、設定與資料表 |
| `kit/` | 給 AI 用的接入包：命令列工具、代跑程式、操作說明 |
| `scripts/` | 本機伺服器、示範資料、API 文件產生器、品質檢查 |
| `docs/migration.md` | 只跟這套系統的前身有關，拆出去用時可以不帶 |
