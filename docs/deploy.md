# 把紀元放上公開網址

寫給架設和維護紀元的人。放上去之後，從任何電腦都能打開儀表板，雲端上的 AI 也能自己連進來。第一次大約十分鐘，照順序做就好。

線上的紀元和你電腦上的是兩份資料，不會互相同步。想把本機的內容帶上去，先在本機的「設定」匯出全部資料，再到線上的「設定」匯入。已分開的站請先確認所在紀元，檔案只包含這個紀元。鑰匙不在備份裡，每個 AI 要重新接一次。

下面的指令都在專案資料夾裡用 PowerShell 執行。會動到線上的只有這幾種：加上 `--yes` 的部署腳本、加上 `--remote` 的 `wrangler`，以及 `wrangler rollback` 和 `time-travel restore`。

## 開始之前

- Cloudflare 的 Workers Paid 方案，每月 5 美元起。免費方案每次請求的運算時間太短，登入和匯入備份都不夠用。
- 一個放在同一個 Cloudflare 帳號裡的網域。現在寫好的是 `aeon.lisheng.cv`，要換成別的，改 `wrangler.jsonc` 裡的 `routes` 和 `AEON_HOST` 兩個地方。

```powershell
npm.cmd install
npx.cmd wrangler login
npx.cmd wrangler whoami
```

第二行會打開瀏覽器請你登入 Cloudflare，第三行確認登入的是哪個帳號。列出不只一個帳號時，先執行 `$env:CLOUDFLARE_ACCOUNT_ID = "帳號編號"`，後面的指令才知道要用哪一個。

## 第一次部署

### 1. 先強制使用加密連線

到 [Cloudflare 儀表板](https://dash.cloudflare.com) 確認這個網址使用 HTTPS。儀表板的檔案由 Cloudflare 直接送出，第一次設定密碼前要先確認 HTTP 也會轉到 HTTPS。已經有轉址就不用重複設定。

**只設定紀元**。同一個網域還有其他網站時，紀元用一條只套用在 `http://aeon.lisheng.cv/*` 的路由。它把原來的路徑和查詢參數一起轉到 HTTPS，沒有連到資料庫。HTTPS 保留原有的自訂網域。

以下指令適用於已有紀元自訂網域的站。第一次啟用這條路由或修改轉址才需要執行。若使用不同網址，先確認設定檔、程式和測試都使用自己的網址。檢查最後一行的七個結果都通過。

```powershell
node --test ops/https/redirect.test.mjs
npx.cmd wrangler deploy --config ops/https/wrangler.json --dry-run
npx.cmd wrangler deploy --config ops/https/wrangler.json
node scripts/deploy.mjs --check
```

**設定整個網域**。若所有網站都應使用 HTTPS，點你的網域，左邊選單點 SSL/TLS，再點 Edge Certificates，把 Always Use HTTPS 打開。這會影響底下所有網站。若從紀元專用路由改用網域設定，確認設定已生效後，只在 Workers Routes 移除紀元的 HTTP 路由，保留 HTTPS 自訂網域。

### 2. 上線

先看它會做什麼。這一行只列出步驟，不會動到任何東西。

```powershell
node scripts/deploy.mjs --dry-run
```

確定之後執行：

```powershell
node scripts/deploy.mjs --yes
```

它依序做五件事：建立資料庫、建立或更新資料表、產生兩個密鑰、放上程式、檢查網址。已經做過的會略過，中途失敗的話，修好原因再執行同一行就好。

兩個密鑰直接交給 Cloudflare，不會顯示在畫面上。其中一個是第一次設定要用的設定碼，會寫進 `.local/deploy/setup-code.txt` 給你看。

### 3. 馬上設定密碼

設定好密碼之前，任何拿到設定碼的人都能成為管理員，所以上線之後要立刻做。

1. 執行 `curl.exe -sI http://aeon.lisheng.cv/`。第一行應該是 301 或 308，而且有一行 `Location: https://` 開頭的網址。不是的話，先回去做第 1 步，不要設定密碼。
2. 打開網站，輸入設定碼，設定至少 12 個字的密碼。完成後刪掉 `.local/deploy/setup-code.txt`。
3. 執行 `node scripts/deploy.mjs --check`，每一行都寫「通過」就完成了。

### 4. 擋下大量湧入的請求

這一條要在網頁上手動加。被擋下的請求不會執行程式，也不會計費。

1. 到 Cloudflare 儀表板，點你的網域，左邊選單點 Security，再點 Security rules。
2. 點 Create rule，選 Rate limiting rules，名稱填 `AEON`。
3. 條件點 Edit expression，貼上 `(starts_with(http.request.uri.path, "/api/") or starts_with(http.request.uri.path, "/agent/") or http.request.uri.path eq "/mcp")`。
4. 計算方式選 IP，次數填 100，時間選 10 seconds。
5. 動作選 Block，時間選 10 seconds，按 Deploy。

免費的網域方案只能有一條這種規則，而且只能用路徑當條件，所以它會套用到同一個網域底下所有網站的相同路徑。那一條已經用掉的話，把上面的條件併進去。

也建議在右上角的 Notifications 加一個 Usage Based Billing 通知，用量超過預期時會寄信給你。

## 更新版本

### 更新之前

1. 跑完三組測試，全部通過才往下做。這些只在你的電腦上執行，不會碰到線上。
2. 到線上的「設定」按「匯出全部資料」，先確認檔案已存在。再用新版本在自己的電腦上打開一份獨立的紀元，到「設定」按「檢查檔案」，選剛下載的檔案。等試著還原成功，核對日期和件數，並在另一份空白紀元實際匯入核對。不要用正式的紀元練習。
3. 執行最後一行，把它寫出的位置記下來，要把資料退回時用得到。程式是哪一版不用先查，部署的指令會寫出來。

```powershell
npm.cmd test
npm.cmd run test:cloud
npm.cmd run test:kit
npx.cmd wrangler d1 time-travel info aeon
```

### 更新

到線上按「全部暫停」，再執行和第一次相同的那一行。

```powershell
node scripts/deploy.mjs --yes
```

它會先寫出線上現在是哪一版，再更新資料表、放上新程式，最後補齊舊程式在這中間寫進去的資料。版本的編號也留在 `.local/deploy/way-back.json`，全部檢查通過才刪掉。密鑰和原有的資料都不會動。中途失敗的話，它會說線上現在是什麼情形，修好原因再執行同一行就好。

`wrangler` 自己記得哪些資料表的變更做過了，只會做剩下的。不要手動重做 `migrations/` 裡的檔案。

| 檔案 | 改了什麼 | 舊資料會怎樣 |
|---|---|---|
| `0001_init.sql` | 最初的資料表 | |
| `0002_life.sql` | 居民的活動、樣本和研究副本 | 居民不會自己開始活動 |
| `0003_eras.sql` | 多份名單、匯入、不限步數 | 原有居民都在創世紀，仍有步數限制 |
| `0004_given.sql` | 任務和世界的摘要、相同的內容只存一份、一次性代碼、活動紀錄的篩選、判斷資料有沒有變 | 摘要由原有紀錄補上。已經發出的鑰匙照樣能用 |
| `0005_restoring.sql` | 記住分段還原的進度 | 只新增一張空表，原有資料不變 |
| `0006_spaces.sql` | 紀元目錄和按連線查詢活動的索引 | 原有內容留在原表，沒有自動改變歸屬 |
| `0007_research.sql` | 館藏、書頁、書籤、作品、固定教材與頁面、三本帳本、分組實驗共十張表 | 保留舊設定，按原編號補回作品及閱讀進度。第 5 版備份仍能匯入，新匯出用第 6 版 |

第七次更新要用上面的部署指令。編號檔只處理原始資料表，部署程式另查紀元目錄，在替換程式前更新各紀元（含已封存的），替換後再查一次。單獨執行資料表更新會漏掉其他紀元。恢復運作前，逐區檢查居民、任務與原有世界紀錄，活動紀錄應只多出暫停等本次管理操作。

若要暫時退回上一版，先維持暫停並匯出各區第 6 版備份。舊程式讀不到新表中的教材、作品、帳本與分組實驗，也無法執行新範本。已有新內容時，應保留新表和備份，修復新版後再開放操作。

### 公開網頁搜尋的額度

預設不使用付費金鑰。選「公開網頁」時會把居民提出的公開搜尋詞和所選網址分別交給 [Firecrawl](https://docs.firecrawl.dev/rate-limits)。共用的免費額度可能不足，紀元不會自己升級方案或額外購買次數。Crossref 的書目查詢與維基百科條目使用各自的服務。

只有擁有者決定使用專屬額度並在服務端設定費用上限後，才需在 Worker 的密鑰設定加入 `AEON_SEARCH_KEY`。本機則可由程序環境提供同名變數。這是選用設定，僅隨伺服器對檢索服務的請求送出。不要把值填進程式、檔案、網址、教材或給 AI 的提示詞。

### 第一次把既有研究分開

只有要把整個舊站指定為紀元一 · 港口貿易，並給創世紀一個新起點時，才做這一步。新安裝和已分開的站略過。先按前述流程驗證備份、保存回復位置、暫停舊站，確認沒有正在還原或尚未完成的工作。檢查這次更新只有預期的遷移，且目錄尚未建立任何紀元。

```powershell
npx.cmd wrangler d1 migrations apply aeon --remote
node scripts/split-spaces.mjs | Set-Content -Encoding utf8NoBOM .local/split-spaces.sql
npx.cmd wrangler d1 execute aeon --remote --file .local/split-spaces.sql
```

這組指令使用 PowerShell 7。執行最後一行前先檢閱產生的 SQL。第一句會拒絕已有紀元的資料庫，最後一句一起登記兩個紀元。原有資料、連線與歷史留在紀元一 · 港口貿易。創世紀的新表一開始沒有居民。首批資料只從擁有者指定的名單匯入一次，逐筆核對姓名和性格，確認沒有額外記憶、世界、任務或使用中的連線。不要將私人名單放進版本庫。

接著執行上述更新程式的指令。回到瀏覽器重新整理，切換至紀元一 · 港口貿易核對原先的總數，再恢復運作。先前打開的舊網頁送出變更時會被拒絕。此後每次匯出及還原都只涵蓋選定的紀元，請分別備份。整個資料庫的時間回復會一起影響所有紀元。

### 更新之後

1. 執行 `node scripts/deploy.mjs --check`，每一行都是「通過」。有哪一行不對，最後會寫出退回更新之前那一版的指令。
2. 登入，看居民、世界、任務和活動紀錄的數量和更新前一樣，打開一個世界按「檢查紀錄」。
3. 按「恢復運作」，請一個原本就接上的 AI 做一件交辦任務，確認舊的鑰匙還能用。

## 退回上一版

### 程式

第一行列出最近十個版本。把要退回的那一版的編號加在第二行後面再執行，不加就是退回上一個。更新時寫出來的就是這個編號。

```powershell
npx.cmd wrangler deployments list
npx.cmd wrangler rollback
```

密鑰會回到那個版本當時的值，中間換過的話，退回之後要再換一次。

退回只換程式，資料表留在新的樣子，不用倒回去，舊程式可以照常使用。在 `0004` 之後退回，會有這些差別：

| 會怎樣 | 之後再更新時 |
|---|---|
| 一次性代碼不能用。鑰匙都還能用 | 沒用過、沒過期的代碼又可以用 |
| 用聊天 AI 替居民選到一半的那一步會先停著，保留時間過了才會讓出來 | 可以接著走 |
| 退回期間完成的任務、整理好的記憶和世界的進度，都照舊程式的方式存 | 部署的指令會補齊新程式要的部分 |
| 新程式匯出的備份放不進舊程式。居民在新程式裡走過一步的話，舊程式之後自己匯出的也放不回去；更新之前匯出的可以 | 這三種檔案都放得回來 |

這張表是在自己的電腦上演練的結果：同一份資料依序用舊程式、新程式、舊程式、新程式打開，頁面、任務、鑰匙和世界的紀錄檢查都正常。還沒有在線上演練過。

### 資料

線上的資料庫可以回到過去 30 天內的任何一刻。這會蓋掉那之後的所有內容，正在進行的操作會中斷，所以先按「全部暫停」，再匯出一份備份。

```powershell
npx.cmd wrangler d1 time-travel restore aeon --timestamp="2026-12-27T08:00:00+08:00"
```

它會先問你確不確定，做完會給你一段文字（bookmark），把 `--timestamp` 換成 `--bookmark=那段文字` 就能反悔。要回到更新之前，請和程式一起退回，兩邊才對得上。

## 換掉密鑰，或忘記密碼

懷疑密鑰外流時執行下面這一行。所有人都要重新登入，設定碼也會換新的，管理員密碼不變。AI 的鑰匙不受影響，那些到「連線」收回。

```powershell
node scripts/deploy.mjs --yes --new-secrets
```

忘記密碼時，先執行上面那一行換一個新的設定碼，再清掉舊密碼。其他資料都不會動。

```powershell
npx.cmd wrangler d1 execute aeon --remote --command "DELETE FROM settings WHERE key IN ('admin_account', 'admin_tries')"
```

接著馬上打開網站，用 `.local/deploy/setup-code.txt` 裡的設定碼設定新密碼，再刪掉那個檔案。

## 花費與限制

每月 5 美元包含 1,000 萬次請求、3,000 萬毫秒運算、250 億列讀取、5,000 萬列寫入和 5 GB 資料庫。儀表板開著時每 4 秒更新一次，每次 2 到 4 個請求，每天開 8 小時的話，一個月大約 65 萬次。沒有任何改變時，每個請求只讀一列就結束。分頁切到背景時，每分鐘只問一次。

`wrangler.jsonc` 裡的這些設定是用來控制花費和保護網址的，不要拿掉：

| 設定 | 作用 |
|---|---|
| `run_worker_first` 只列 API 的路徑 | 儀表板的檔案免費送出，程式只在需要時執行。不要改成 `true` |
| `limits.cpu_ms` 是 10000 | 一次請求最多算 10 秒 |
| `observability.enabled` 是 `false` | 不保存執行紀錄。紀錄按量計費，也會留下訪客的位址 |
| `workers_dev` 與 `preview_urls` 都是 `false` | 沒有第二個網址可以繞過網域上的規則 |
| `ratelimits` | 沒有有效鑰匙的來源，每分鐘最多約 30 次 |

| 方案的限制 | 數字 | 對紀元的影響 |
|---|---|---|
| [一次請求的記憶體](https://developers.cloudflare.com/workers/platform/limits/) | 128 MB | 第 5、6 版備份原檔分段放回，較舊或重新排版的檔案需整份送出。匯出時邊讀邊送 |
| [一次請求的查詢](https://developers.cloudflare.com/d1/platform/limits/) | 1 萬次，一批寫入算一次 | 平常用不到。一次放回很大的備份時最接近 |
| 一批寫入的時間 | 30 秒 | 同上 |
| 資料庫大小 | 10 GB | 相同的內容只存一份，所以長得很慢 |
| [回到過去的資料](https://developers.cloudflare.com/d1/reference/time-travel/) | 30 天 | 更早的要靠你自己匯出的備份 |

## 還沒有驗證過的

- 公開網址模式的整份上限是 10 MiB，分段上限設為 250 MiB。請保留匯出時的原檔，試放前確認空間能同時容納現有與待還原的資料和索引。舊版大檔可先在獨立的本機紀元放回再重新匯出。本機驗證不代表已在線上驗過記憶體、寫入量、耗時或帳單。
- 線上資料庫回到過去的某一刻，還沒有實際做過。
- `0004_given.sql` 還沒有套用到線上，只在本機模擬的線上資料庫走過。
