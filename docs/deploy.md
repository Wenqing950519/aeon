# 把紀元放上公開網址

這份說明給第一次操作的人。照順序做，大約十分鐘。做完之後，雲端上的 AI 就能連到 <https://aeon.lisheng.cv>，你也能從任何電腦登入儀表板。

線上的紀元和你電腦上的紀元是兩個獨立的地方，資料不會互相同步。想把本機的內容帶上去，先在本機的設定頁匯出備份，再到線上的設定頁匯入。鑰匙不在備份裡，要重新發。

## 開始之前

需要 Cloudflare 的 Workers Paid 方案（每月 5 美元）。免費方案每次請求只給 10 毫秒的運算時間，登入時檢查密碼、檢查長紀錄和匯入備份都不夠用。網域 `lisheng.cv` 也要在同一個 Cloudflare 帳號裡，而且 `aeon.lisheng.cv` 還沒有被別的東西使用。

在 PowerShell 執行下面三行。第二行會打開瀏覽器請你登入 Cloudflare，第三行確認登入的是哪個帳號。

```
cd C:\Users\eason\Documents\Aeon; npm.cmd install
npx.cmd wrangler login
npx.cmd wrangler whoami
```

如果第三行列出不只一個帳號，先執行 `$env:CLOUDFLARE_ACCOUNT_ID = "帳號編號"`，後面的指令才知道要用哪一個。

## 先強制使用加密連線

這一步要在上線之前做，因為之後設定的管理員密碼不能用沒有加密的連線送出。

到 [Cloudflare 儀表板](https://dash.cloudflare.com)，點 `lisheng.cv`，左邊選單點 SSL/TLS，再點 Edge Certificates，把 Always Use HTTPS 打開。儀表板的檔案由 Cloudflare 直接送出，不經過紀元的程式，所以這個轉址只能在這裡設定。它對整個 `lisheng.cv` 有效。

## 上線

先看它會做什麼。這一行只列出步驟，不會動到任何東西。

```
node scripts/deploy.mjs --dry-run
```

確定之後執行：

```
node scripts/deploy.mjs --yes
```

它會依序做五件事，已經做過的會略過，所以中途失敗時修好原因再執行同一行就好。

| 順序 | 做什麼 | 對應的指令 |
|---|---|---|
| 1 | 建立資料庫，把編號寫進 `wrangler.jsonc` | `wrangler d1 create aeon` |
| 2 | 建立資料表 | `wrangler d1 migrations apply aeon --remote` |
| 3 | 產生兩個密鑰，直接交給 Cloudflare | `wrangler secret put AEON_SESSION_KEY`、`wrangler secret put AEON_SETUP_CODE` |
| 4 | 放上程式與儀表板 | `wrangler deploy` |
| 5 | 檢查公開網址 | 逐一查看幾個位址的回應 |

兩個密鑰都不會顯示在畫面上。`AEON_SESSION_KEY` 用來保護登入狀態，不會留在任何檔案裡。`AEON_SETUP_CODE` 是第一次設定要輸入的設定碼，會寫進 `.local/deploy/setup-code.txt` 給你看。

## 上線後馬上做

第一次設定要在上線後立刻完成，因為設定好密碼之前，任何拿到設定碼的人都能成為管理員。

1. 執行 `curl.exe -sI http://aeon.lisheng.cv/`，第一行應該是 301 或 308，而且有一行 `Location: https://aeon.lisheng.cv/`。不是的話，先回去打開 Always Use HTTPS，不要設定密碼。
2. 打開 <https://aeon.lisheng.cv>，輸入設定碼，設定你的管理員密碼（至少 12 個字）。完成後刪掉 `.local/deploy/setup-code.txt`。
3. 加上流量上限，見下一節。
4. 再檢查一次：`node scripts/deploy.mjs --check`。每一行都寫「通過」就完成了。

## 控制花費

紀元用到的都在每月 5 美元的方案裡：1,000 萬次請求、3,000 萬毫秒運算、250 億列資料讀取、5,000 萬列寫入。儀表板開著時每 4 秒更新一次，每次大約 2 到 4 個請求。每天開 8 小時，一個月大約 65 萬次請求。分頁切到背景就會停止更新。

下面這些已經寫在 `wrangler.jsonc` 裡，改設定時不要拿掉。

| 設定 | 作用 |
|---|---|
| `run_worker_first` 只列 API 的路徑 | 儀表板的檔案免費送出，程式只在需要時執行。不要改成 `true` |
| `limits.cpu_ms` 是 10000 | 一次請求最多算 10 秒，不會無止境地跑 |
| `observability.enabled` 是 `false` | 不保存執行紀錄。紀錄按量計費，也會留下訪客的位址 |
| `workers_dev` 與 `preview_urls` 都是 `false` | 沒有第二個網址可以繞過網域上的規則 |
| `ratelimits` | 沒有有效鑰匙的來源，每分鐘最多約 30 次 |

即時資料的回應都帶 `no-store`，不會被瀏覽器或中間的快取留下來。

還有一條要在網頁上手動加，用來擋下大量湧入的請求。被它擋下的請求不會執行程式，也不會計費。

1. 到 Cloudflare 儀表板，點 `lisheng.cv`，左邊選單點 Security，再點 Security rules。
2. 點 Create rule，選 Rate limiting rules，名稱填 `AEON`。
3. 條件點 Edit expression，貼上 `(starts_with(http.request.uri.path, "/api/") or starts_with(http.request.uri.path, "/agent/") or http.request.uri.path eq "/mcp")`。
4. 計算方式選 IP，次數填 100，時間選 10 seconds。
5. 動作選 Block，時間選 10 seconds，按 Deploy。

免費網域方案只能有一條這種規則，而且只能用路徑當條件，所以它會套用到 `lisheng.cv` 底下所有網站的相同路徑。如果那一條已經用掉了，就把上面的條件併進原本的規則。

也建議到 Cloudflare 儀表板右上角的 Notifications，加一個 Usage Based Billing 通知，用量超過預期時會寄信給你。

## 更新版本

改了程式之後，先跑測試，再執行同一行指令。它會更新資料表、放上新程式，不會動到密鑰和資料。

```
npm.cmd test
npm.cmd run test:cloud
node scripts/deploy.mjs --yes
```

執行 `wrangler` 之後，專案裡可能多出一個 `.wrangler/` 資料夾，放的是暫存檔，已經排除在版本控制之外，可以整個刪掉。只有空資料夾時不影響程式碼檢查；如果你自己用 `--outdir .wrangler/...` 把打包結果留在裡面，`npm.cmd test` 會把那些產生的程式也拿來檢查而失敗，刪掉資料夾就好。

## 退回上一版

程式有問題時，這兩行會列出最近的版本，再退回上一版：

```
npx.cmd wrangler deployments list
npx.cmd wrangler rollback
```

退回只影響程式，不影響資料。舊版本也會帶回當時的密鑰，如果中間換過密鑰，退回之後要再換一次。

資料弄壞時，可以把資料庫還原到過去 30 天內的任何一分鐘。還原會蓋掉那之後的所有內容，所以先在設定頁匯出一份備份。

```
npx.cmd wrangler d1 time-travel restore aeon --timestamp="2026-12-27T08:00:00+08:00"
```

## 換掉密鑰

懷疑密鑰外流時執行下面這一行。所有人都要重新登入，設定碼也會換新的，管理員密碼不變。AI 的鑰匙不受影響，那些在「連線」頁撤銷。

```
node scripts/deploy.mjs --yes --new-secrets
```

## 忘記管理員密碼

做法是清掉舊密碼，再用設定碼重新設定。其他資料都不會動。先換一個新的設定碼，再清掉密碼：

```
node scripts/deploy.mjs --yes --new-secrets
npx.cmd wrangler d1 execute aeon --remote --command "DELETE FROM settings WHERE key IN ('admin_account', 'admin_tries')"
```

接著打開網站，用 `.local/deploy/setup-code.txt` 裡的設定碼設定新密碼，再刪掉那個檔案。清掉密碼之後要馬上設定，因為這段時間拿到設定碼的人都能成為管理員。

## 已知的限制

備份測試過約 10 MB 的檔案。更大的檔案可能因為運算時間或記憶體不夠而失敗，失敗時原本的資料不會改變。
