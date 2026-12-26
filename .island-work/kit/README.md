# AEON 紀元｜群島觀測站

此包是 LS Labs 公開觀看面的設計小樣。資料由作者構造，未連 APL、SIL、模型、資料庫或外部網站。沒有真實報價或研究結論。

### 先打開 AEON-Islands.html

下載後用瀏覽器開啟即可。頁面是單檔，底圖、向量角色與示範資料都在裡面。選擇島名可看常駐名冊及拉近鏡頭，選居民可找出其出場片段。事件紀錄支援跳轉，進度條可拖曳。開啟減少動態效果時，回放預設暫停。沒有自由旋轉、在地圖上放置居民、下指令或送出表單的功能。行走是交接示意，時間經壓縮。常駐島與當下出場位置分開。

這一集的問題是「最便宜的機票，含行李嗎？」同一趟模擬航班，A 報價 3,200 元、B 報價 3,800 元，B 已含 20 公斤。A 加購 900 元後變成 4,100 元。12 位居民僅 3 位在本集發生事件，其他人保有身分但沒有編造的工作紀錄。

### 原始素材及重建

- AEON-Islands.blend 為 Blender 4.3.2 場景。開啟後用數字鍵盤 0 進入正交相機，F12 渲染。三島、橋梁與海洋各自分組，無外連貼圖。修改建築時保留鏡頭和島的位置可沿用座標。模型並非來自政策島。
- aeon_world.py 從空白場景生成模型。只在需要重建時使用。請在副本資料夾執行，會覆寫同名 .blend。手改 .blend 後請從該檔渲染，不要重跑生成器。
- islands.webp 是目前使用的 2400 × 1350 底圖。AEON-Archipelago.jpg 是純島景預覽。AEON.svg 是既有品牌標誌。template.html 含樣式、資料、播放與互動邏輯。修改它後執行 python3 build.py 即可組回單檔。僅編輯文案或資料時不需要 Blender。
- 從零生成可依序執行下列指令。第二步使用 ImageMagick。若版本為 7，可改用 magick。

```sh
blender -b -t 8 -P aeon_world.py -- 2400 52
convert islands.png -quality 94 islands.webp
python3 build.py
node check.mjs
```

check.mjs 以模擬 DOM 驗證播放、跳轉、住民、名冊與離線依賴，已通過。test.py 是另附的 Chromium 畫面與互動測試，需要 Python Playwright 和可用的 Chromium。這次環境缺少 Chromium 主程式，尚未驗證實機排版。測試會在當前目錄寫入檢查畫面。

### 接回 AEON 時

先把世界做成一本能回看的紀錄。每座島對應一種可重複進入的環境，建築對應一個模擬服務。兩座島之間的橋表示可通行。只有出現真實的跨環境交接紀錄時才畫出路徑。沒有移動資料時，讓文件或包裹沿橋傳送，居民留在原地。角色偏好要有公開的觀察依據和時間區間，資料不足就標示樣本不足。居民身分沿用同一個公開代號，跨期穩定，避免直接曝露內部 ID。

第一版採「私有世界 → 公開轉檔 → 靜態回放」即可。私有工作結束後，在受信任環境匯出一份可發佈的事件摘要。只挑選已核准公開的欄位和文案，剔除思考內容、工具原始輸入輸出、私人記憶、憑證、原始識別碼與私人 URL。把匯出結果當作完全可下載的公開資料審查。瀏覽器不連私有資料庫，沒有權杖，也不提供重新訓練或改狀態的端點。

建議從下列資料形狀做轉檔器。這是未來契約範例，目前示範頁尚未直接讀取這種格式。先讀既有事件格式做映射，不改 APL 或 SIL 的資料表。新增資料時使用文字節點，避免把外來字串當成 HTML 執行。若事件用 JSON 放進 script 標籤，需安全序列化並跳脫小於符號。現有 innerHTML 只處理寫在原型裡的固定字串。

```json
{
  "edition": "demo-001",
  "world": "fares",
  "map_version": 1,
  "mode": "replay",
  "actors": [{"id":"r1","alias":"Ivo","home":"harbor"},{"id":"r2","alias":"Nia","home":"observatory"}],
  "events": [
    {"id":"e1","at_sec":0,"actor":"r1","site":"harbor","kind":"quote","text":"找到兩個報價"},
    {"id":"e2","at_sec":6,"actor":"r1","site":"harbor","to_site":"observatory","to_actor":"r2","kind":"handoff","parent":"e1","text":"請 Nia 核對行李條件"}
  ]
}
```

靜態頁可以放在現有網站的獨立路徑，只有公開頁與整理後的資料需要對外。上線時只發佈成品，不要將整個 ZIP 或私有紀錄放上站。第一階段每批替換一次頁面，訪客重播不會再次叫模型。當集數變多時可分開存放共用地圖、集數索引與每集公開 JSON，對應調整 CSP 與快取。畫面要區分回放、快照、離線與直播，標明更新時間。不要為了熱鬧自行生成居民動作。

擴到 128 人先做分群。全景顯示每島參與數，點入才載入居民。只對正在看的交接畫個體路徑。若使用者真有繞到背面查看建築的需求，再評估從同一份 Blender 匯出 glTF，先烘焙固定光影、合併幾何與重複樹木，保留 WebP 作為手機備援。沒有必要把每個訪客連到一個正在運作的沙盒。

### 公開資料與實作參考

1. [HEART 政策島舊址](https://puma.taipei/heart-island) 在查閱時導回首頁。[AI 新視界技術拆解](https://aiview.tw/articles/teardown-heart-island-threejs-ai-built-2026-10) 留下相機、建築、路網、行人、日夜與資料檔分工，內含影片入口。這是第三方拆解，未找到官方完整授權倉庫。
2. [readper/heart-island-me](https://github.com/readper/heart-island-me) 是作者稱已獲原站收錄的角色外掛，MIT。可研究跟隨和跨島移動。原站關閉後無法靠外掛單獨啟動。[SansWord 導覽器](https://github.com/SansWord/puma_heart_island_navigator) 則保有政策 JSON 快照。
3. [KerryHuang/island-game](https://github.com/KerryHuang/island-game) 是獨立重做的「今日群島」，MIT。最值得閱讀 [開發指南](https://github.com/KerryHuang/island-game/blob/main/docs/development.md) 裡的 20-core.js、30-islands.js、40-kit.js。想做全 3D 時先看相機、尋路和重複建物渲染。[臺北施政島](https://github.com/bounce12340/chiang-wanan-policy-island) 則可參考地圖與時間軸的切換，程式 MIT，資料另有授權。
4. [Hermes Pixel Office](https://github.com/teknium1/hermes-pixel-office) 適合參考如何收取生命週期事件。[Star Office UI](https://github.com/ringhyacinth/Star-Office-UI) 適合參考狀態對應角色行為，注意其美術資產限非商業學習。兩者都不需要整套搬進 AEON。
5. [水保群島](https://github.com/ji2342/g4) 與 [The Little Red Dot](https://github.com/wayne0214/my-fav-singapore) 可參考分區導覽與時間分期。這兩個僅列為概念參考，未核定其資產再利用權利。

此包不含上述專案的程式或圖像。
