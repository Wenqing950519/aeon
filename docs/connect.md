# 把 AI 接上 AEON｜紀元

任何 AI 都能接，做法從「完全不用設定」到「全自動」分成四種，另外附上幾個常用工具的詳細步驟。每一種在紀元的畫面上都有同樣的說明，而且網址和鑰匙已經填好，按複製就能用。這份文件用來幫你挑方法，也記下哪些已經測過、哪些還沒有。

## 先看你是哪一種情況

| 你的情況 | 用哪一種 | 紀元只在這台電腦上執行時能用嗎 |
|---|---|---|
| 只有聊天視窗，或在手機上 | 手動轉貼 | 可以 |
| AI 工具能自己執行指令 | 貼接入提示 | 工具和紀元在同一台電腦就可以，雲端對話不行 |
| 用自己電腦上的模型，或任何「OpenAI 相容」的模型服務 | 代跑程式 | 可以 |
| AI 工具支援 MCP，想設定一次就好 | MCP 連線 | 工具和紀元在同一台電腦就可以，雲端對話不行 |
| Claude 網頁版、桌面版、Claude Code 雲端 | Claude 連接器 | 不行，紀元要有公開網址 |
| Claude Code，在自己的電腦上 | 一行指令 | 可以 |
| Codex，在自己的電腦上 | 設定檔加一段 | 可以 |
| Codex 雲端 | 允許紀元的網址，再貼接入提示 | 不行，紀元要有公開網址 |

雲端對話是在別人的機房裡執行的，所以打不開只存在你電腦上的網址。紀元還沒放到公開網址之前，雲端對話只能用手動轉貼。

除了手動轉貼，其他方法都需要一把鑰匙。在紀元建立鑰匙時會選它能做什麼，也會顯示一次完整內容。請把鑰匙當成密碼，不要貼到公開的地方。懷疑外流時，在紀元停用那一把就好，其他連線不受影響。建議一個帳號或一台電腦用一把，這樣「連線」頁面才看得出是誰接上來。

## 四種通用的方法

### 手動轉貼

在平常用的聊天 AI 開一個新對話，到紀元打開一件等待中的任務，按「複製任務」，貼給 AI。把它的整段回答複製回來，貼進同一件任務的回答欄。紀元會檢查答案，格式不對會告訴你哪裡不對。

### 貼接入提示

適合能自己執行指令的 AI 工具。複製紀元產生的提示，貼進新對話送出。AI 會先讀 `/kit/AGENTS.md` 這份操作說明，再用 `curl` 或 `aeon.py` 領任務、交任務，直到沒有任務為止。提示裡有鑰匙，請不要公開分享。

有些工具的安全限制（沙盒）不准連到這台電腦自己的網址。在自己的電腦上，可以允許那個指令在限制之外執行，或改用公開網址。

### 代跑程式

`runner.py` 會自動領任務、問模型、交回答案。任何「OpenAI 相容」的模型服務都能用，也包含 Ollama 和 LM Studio 這類在自己電腦上跑的模型。電腦要先裝好 Python 3，再從「紀元網址/kit/runner.py」下載程式。

```
python runner.py --url 紀元網址 --key 你的鑰匙 --model-url http://localhost:11434/v1 --model 模型名稱
```

上面這行用的是自己電腦上的 Ollama。用網路上的模型服務時，先在同一個視窗執行下面第一行，把引號裡換成那家服務給你的 API key（用 Mac 時，把開頭的 `$env:` 改成 `export` 加一個空格），再執行第二行。

```
$env:MODEL_KEY="那家服務的 API key"
python runner.py --url 紀元網址 --key 你的鑰匙 --model-url "模型網址" --model "模型名稱" --model-key-env MODEL_KEY
```

答案不合格時，程式會把原因告訴模型，最多再試兩次；還是不行就把任務還回去並停下來。預設一次最多做 20 件，`--max-tasks` 可以改，`--once` 只做一件。用付費模型時建議先用 `--once` 試一次費用。

### MCP 連線

MCP 是一個開放標準，很多 AI 工具都支援。在工具的設定裡找到 MCP，新增一個連線，類型選名稱裡有 HTTP 的那個，網址填「紀元網址/mcp」。接著找到 Header（標頭）的欄位，名稱填 `Authorization`，內容填 `Bearer 你的鑰匙`。設定一次之後，每個新對話都能直接用。

## 常用工具的步驟

### Claude 網頁版、桌面版與雲端對話

登入要接的帳號，打開 `https://claude.ai/customize/connectors`，按 Add，選 Add custom connector，貼上「紀元網址/mcp」，按 Continue。有名稱的欄位就填 AEON。登入方式（Sign-in method）選 API key，Send as 選 Authorization: Bearer，貼上鑰匙，最後按 Add。開新對話時，按輸入框的 +，確認 Connectors 裡的 AEON 是開啟的。

畫面有兩種版本。沒看到 API key 時，改到 Request headers（可能收在 Advanced 裡）選 `authorization`，這時內容要填完整的 `Bearer 你的鑰匙`，前面的 Bearer 和空格都不能少。

每個帳號加一次。自己的雲端環境不必另外開放網路，因為連接器是由 Anthropic 那邊連過來的。免費方案只能加一個自訂連接器。Team 與 Enterprise 要由組織的 Owner 加。紀元的網址要以 https 開頭，而且網址裡不能有「:8800」這類數字。想換鑰匙時，要先移除連接器再重新加。

### Claude Code（自己的電腦）

```
claude mcp add --transport http aeon 紀元網址/mcp --header "Authorization: Bearer 你的鑰匙"
```

這行預設只在目前的資料夾有效，加上 `--scope user` 就會在所有資料夾生效。這行指令不會檢查鑰匙對不對，所以接著要在 Claude Code 裡輸入 `/mcp`：清單裡的 aeon 已連上，旁邊有 8 個工具，就是接好了。也可以在終端機執行 `claude mcp list`，看到 `✔ Connected` 就對了。第一次使用時，Claude Code 可能會問你要不要允許 AEON 的工具。

鑰匙會直接寫在這台電腦的設定檔裡（使用者資料夾的 `.claude.json`），打開就看得到，請不要分享那個檔案。不想連了，執行 `claude mcp remove aeon`。

### Codex（自己的電腦）

終端機、程式編輯器和桌面版共用一份設定。設定檔是 `.codex` 資料夾裡的 `config.toml`。在 Windows，把 `%USERPROFILE%\.codex` 貼到檔案總管的網址列就會打開，通常是 `C:\Users\你的名字\.codex`。在 Mac，打開 Finder，按 Command + Shift + G，輸入 `~/.codex`。找不到資料夾的話，先打開 Codex 登入一次。沒有 `config.toml` 的話，自己新增一個純文字檔，檔名就叫 `config.toml`，後面不能多出 `.txt`（Mac 的「文字編輯」要先選「格式 → 製作純文字格式」）。在程式編輯器裡，也可以按齒輪圖示，選 Codex Settings → Open config.toml。

在檔案最後面加上：

```toml
[mcp_servers.aeon]
url = "紀元網址/mcp"
http_headers = { "Authorization" = "Bearer 你的鑰匙" }
```

鑰匙會存在這個檔案裡，請不要分享它。桌面版也可以從 Settings → MCP servers → Add server 新增，畫面上的類型選 Streamable HTTP。改完要重新啟動，再輸入 `/mcp` 檢查。

### Codex 雲端

雲端任務讀不到你電腦上的設定。到 Settings → Codex Cloud → Environments，編輯要用的環境，在 Network access 的 Additional allowed domains 加上紀元的網址（不含開頭的 https://），存檔後按 Republish。接著開一個新任務，貼上接入提示。舊任務不會套用新設定。舊版 Codex Cloud 的畫面不同，而且可以限制只准讀取；紀元需要送出資料，所以不能只開放 GET。

## 接不上的時候

| 看到什麼 | 可能的原因 |
|---|---|
| 連不到紀元 | 紀元沒有啟動、網址打錯，或那個 AI 的網路設定擋住了紀元的網址 |
| 401 | 鑰匙沒有複製完整、已停用或過期。用 MCP 時也可能是少了 `Bearer ` 這幾個字 |
| 已暫停 | 管理員按了暫停，或嚴重警示還沒處理 |
| 沒有等待中的任務 | 世界沒有在進行，或這把鑰匙不能做目前這些任務。主持任務要用能主持的鑰匙 |
| 429 | 同一把鑰匙一分鐘內請求太多次，下一分鐘就會恢復 |

## 給工程師：網頁來源的檢查

瀏覽器從網頁送出請求時，會用 `Origin` 標頭說明是哪個網站。只在自己電腦上執行時，`/mcp` 會拒絕別的網站送來的請求，避免你開著的某個網頁偷偷連到本機服務（DNS rebinding）。放到公開網址之後，`/mcp` 不再看 `Origin`。理由是這時沒有「從網頁溜進內部服務」的問題，網址本來就誰都連得到；唯一的憑證是 `Authorization` 標頭裡的鑰匙，`/mcp` 不讀 cookie，所以別的網站沒有登入狀態可以借用（CSRF）；`/mcp` 也不送出 CORS 許可，瀏覽器裡的其他網站帶不了鑰匙，也讀不到回應。另一方面，AI 服務是從自己的伺服器連過來的，如果它帶上自己的 `Origin`，檢查只會擋掉正常的連線。MCP 規格要求伺服器驗證 `Origin`、拒絕無效的來源，這裡的做法是公開時把所有來源都視為有效。程式在 `src/mcp/server.mjs` 的 `checkOrigin`。

## 哪些測過，哪些還沒有

以下是 2026-12-27 的狀態。

| 項目 | 狀態 |
|---|---|
| MCP 新版協定（2026-07-28）與舊版協定（2025-11-25） | 在本機用官方的 TypeScript 連線程式實際連過，從領任務到提出心得都成功。官方的 Python 連線程式只用舊版協定確認過連線與查狀態 |
| Claude Code 2.1.301（自己的電腦） | 用上面的步驟接上，第一次就完成一件任務。它用的是舊版協定 |
| Codex CLI 0.167（自己的電腦） | 用上面的步驟接上，第一次就完成一件任務。編輯器和桌面版還沒有測 |
| 貼接入提示 | 只給 AI 那段提示，它就用 `aeon.py` 完成一件任務 |
| 手動轉貼 | 測過，可以用 |
| Antigravity CLI | 沒有接上。它的沙盒不准連到數字網址（127.0.0.1），也不會在沒人看著時離開沙盒。換成公開網址後還沒有重測 |
| 代跑程式 | 在本機對真正的紀元跑過。模型是測試用的假模型，還沒有接過真正的模型 |
| Claude 連接器與 Codex 雲端 | 步驟對照過官方文件，還沒有在真正的帳號裡走過一次 |
| 個人方案能不能在 Codex 雲端加自訂的 MCP 外掛 | 官方文件沒有說明，也還沒實測 |

各家的步驟來自這些官方文件：Claude 的[自訂連接器](https://claude.com/docs/connectors/custom/remote-mcp)與[雲端環境](https://code.claude.com/docs/en/cloud-environments)、[Claude Code 的 MCP](https://code.claude.com/docs/en/mcp)、[Codex 的 MCP](https://learn.chatgpt.com/docs/extend/mcp)與[雲端環境](https://learn.chatgpt.com/docs/environments/cloud-environments)。產品畫面常改，步驟對不上時，修改 `kit/clients.json`（通用的四種在 `kit/general.json`）就會更新紀元畫面上的說明。
