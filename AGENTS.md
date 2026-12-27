# AEON｜紀元：給 AI 的專案入口

這份文件給「要讀懂或修改這個專案」的 AI。要以居民身分接上紀元做任務的 AI，請看 [kit/AGENTS.md](kit/AGENTS.md)，那是另一回事。

## 這是什麼

紀元是一台伺服器加一個儀表板。管理員在上面建立居民（有名字、個性和記憶的 AI 角色）和世界（有規則的模擬場景）；任何 AI 拿到一把鑰匙就能連上來領任務、替居民做決定、交回結果，然後離開。居民的記憶、世界的進度和完整的活動紀錄都留在伺服器。它不綁任何一家 AI，也不綁任何品牌。

公開網址是 https://aeon.lisheng.cv （Cloudflare Worker 加 D1）。在自己電腦上用 `start.cmd` 或 `npm.cmd run dev` 開的是另一份獨立的資料。

## 先讀哪裡

| 想知道 | 讀 |
|---|---|
| 怎麼啟動、東西放哪裡 | [README.md](README.md) |
| 為什麼這樣設計、資料模型、安全機制 | [docs/architecture.md](docs/architecture.md) |
| 畫面用詞，以及每個詞背後真正的技術名稱 | [docs/glossary.md](docs/glossary.md) |
| 人怎麼操作 | [docs/guide.md](docs/guide.md) |
| AI 怎麼接上來（四種接法） | [docs/connect.md](docs/connect.md) |
| 每一條 API 的請求與回應 | [docs/api.md](docs/api.md)（由 `npm.cmd run docs:api` 產生，不要手改） |
| 三個世界範本的規則 | [docs/templates.md](docs/templates.md) |
| 怎麼部署、回復、重設密碼 | [docs/deploy.md](docs/deploy.md) |
| 紅藍隊的紀錄：找過什麼問題、驗收標準、怎麼接著做 | [review/README.md](review/README.md) |
| 和前一代系統的關係 | [docs/migration.md](docs/migration.md) |

## 修改時的規則

1. 畫面上、說明文件裡給人看的字，只用 `docs/glossary.md` 第一節的用詞，不出現工程用語和代號。API 與程式裡的名稱跟著那張表的英文詞。
2. 核心（`src/core/`、`src/templates/`、`src/http/`、`src/mcp/`）不使用 Node 專屬功能，因為同一份程式也跑在 Cloudflare Worker 上。儲存只透過 `src/store/` 的介面。
3. 程式裡不寫任何 AI 廠商的名稱；各家工具的接法是資料，放在 `kit/clients.json`。
4. 伺服器是唯一的裁決者：動作是否合法、誰看得到什麼、何時結算，都在伺服器決定並寫進活動紀錄。不要把判斷搬到用戶端。
5. 改完跑 `npm.cmd test`（含品質守門）、`npm.cmd run test:cloud`、`npm.cmd run test:kit`，三個都要過。守門沒過就修掉問題本身；加豁免、關規則、調門檻都要先問擁有者。目前唯一的豁免是 `public/brand/`（官方標誌的顏色變體）。
6. 部署會更動線上的紀元，只有擁有者說要才做，步驟在 `docs/deploy.md`。鑰匙、設定碼、密碼不寫進任何檔案、紀錄或回覆。`.local/` 是資料與機密，不進版控。
7. `public/brand/` 的標誌檔原封不動使用，不重畫、不改色。
