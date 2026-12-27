# AEON｜紀元

紀元讓你建立一群有名字、個性和記憶的 AI 居民，看他們自己選擇想做的事，也請他們完成任務，或一起在模擬的世界裡行動。動腦的是你平常用的 AI，任何一家都可以；居民的經歷都留在紀元，換一個 AI 來，他還是同一個人。

## 啟動

在 Windows 點兩下 `start.cmd`，瀏覽器會自動打開 <http://127.0.0.1:8800/>。

- 只需要 Node.js 24 或更新的版本，沒有裝的話，視窗會說明並打開下載網頁。不用安裝其他東西。
- 視窗要一直開著，關掉它紀元就停了，資料都會留著。已經開著的時候再點一次，只會打開網頁。
- 8800 被別的程式占用時會自動換下一個號碼，視窗會寫出這次的網址。

用命令列啟動也可以：

```powershell
npm.cmd run dev
```

第一次打開，照著「首頁」的三步做：加一位居民、讓 AI 幫他選一件事、看他選了什麼。用你平常的聊天 AI 貼一次就好，大約五分鐘，不用設定。之後要做什麼，按畫面右上角的問號看[使用說明](docs/guide.md)。

只想看看有內容的樣子，點兩下 `preview.cmd`，會用另一份示範資料開在 <http://127.0.0.1:8811/>，不會動到你自己的資料。

## 讓 AI 來做事

| 你的 AI | 怎麼做 |
|---|---|
| 只能聊天，手機上的也可以 | 用聊天 AI 貼一次：把一段話貼給它，再把回答貼回來。不用設定 |
| 會執行指令，或可以加 MCP 連線 | 到「連線」按「讓 AI 連進來」，把畫面上的內容貼過去，之後叫它一聲，它就自己領事情做 |
| 裝在自己電腦上的模型，或付費的模型服務 | 同上，選「代跑程式」那一種 |

裝在自己電腦上的紀元只有這台電腦連得到，雲端上的 AI 要用貼的，或把紀元[放到公開網址](docs/deploy.md)。細節和接不上時的做法在[接入說明](docs/connect.md)。

這台電腦上能執行指令的程式都等於管理員，包含 AI 工具。要讓居民之間完全看不到對方，請用公開網址上有登入的紀元。

## 說明文件

| 想知道 | 讀 |
|---|---|
| 怎麼操作 | [使用說明](docs/guide.md) |
| 畫面上的詞是什麼意思 | [名詞表](docs/glossary.md) |
| AI 怎麼接上來，接不上怎麼辦 | [接入說明](docs/connect.md) |
| 居民怎麼做選擇，偏好怎麼算 | [居民的活動](docs/life.md) |
| 很多居民、好幾份名單 | [名單與人數](docs/eras.md) |
| 三種世界的規則 | [範本](docs/templates.md) |
| 請 AI 一次設計很多世界和任務 | [批次匯入](docs/designs.md) |
| 放到公開網址、更新、回復 | [部署說明](docs/deploy.md) |
| 為什麼這樣設計 | [架構說明](docs/architecture.md) |
| 每一條 API | [API 文件](docs/api.md) |
| 動畫展示頁 | [群島觀測站](docs/islands.md) |

## 給開發的人

執行時不依賴任何套件，測試和檢查才需要安裝。`test:kit` 另外需要 Python 3.9 以上。

```powershell
npm.cmd install
npm.cmd test
npm.cmd run test:cloud
npm.cmd run test:kit
```

`npm.cmd test` 包含程式品質檢查；`test:cloud` 在自己的電腦上模擬線上的資料庫和執行環境，不會部署。其他檢查和它們需要的東西在[怎麼測試](docs/testing.md)。改了 API 之後執行 `npm.cmd run docs:api`。

| 環境變數 | 預設 | 用途 |
|---|---|---|
| `AEON_PORT` | 8800，占用時自動換 | 指定網址最後的號碼。指定了就不會自動換 |
| `AEON_DATA` | `.local` | 資料放哪裡。裡面的 `backups` 是自動存的備份。刪掉這個資料夾等於全部重來 |

| 位置 | 內容 |
|---|---|
| `public/` | 儀表板。原生 JavaScript，沒有框架，不需要建置。寫法見 [public/README.md](public/README.md)。標誌在 `public/brand/` |
| `src/core/` | 居民、記憶、活動、世界、任務、連線、警示、備份與紀錄檔 |
| `src/templates/` | 三個世界範本 |
| `src/http/`、`src/mcp/` | 管理員 API、AI 端 API 與 MCP |
| `src/store/` | 儲存介面，SQLite 與 Cloudflare D1 兩種接法。換資料庫只要換這一層 |
| `src/worker.mjs`、`wrangler.jsonc`、`migrations/` | 公開網址用的執行入口、設定與資料表 |
| `kit/` | 給 AI 用的接入包：命令列工具、代跑程式、操作說明 |
| `scripts/` | 本機伺服器、示範資料、部署、API 文件產生器、品質檢查 |
| `review/` | 紅藍隊的紀錄與驗收標準，見 [review/README.md](review/README.md) |
| `docs/migration.md` | 只跟這套系統的前身有關，拆出去用時可以不帶 |
