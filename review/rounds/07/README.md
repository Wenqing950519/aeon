# 第七輪驗收｜多紀元分組實驗

檢查基準為 `9a54060`，對應[四階段規格](../../../docs/experiment-plan.md)。以下用隔離環境和合成居民驗證功能。沒有把腳本產生的選擇當成真實模型對品牌的反應。

## 修改前的核查

1. 港口市集與自由世界交回決定就會觸發代跑程式的心得提問。最後一人交卷、每人都已交卷、主持人已裁決是不同狀態。現在以結算紀錄為準，訪問者只能取回自己的決定、當時的任務與可見結果。測試見 [reflection](../../../test/reflection.test.mjs)。
2. 在 Node 24.21.0 隨附的 SQLite 3.53.4 與本機 workerd 的 D1 各建立一張暫用 FTS5 表，放入「harbor 漁港」，用「漁港」比對都得到一筆。[D1 支援的 SQL](https://developers.cloudflare.com/d1/sql-api/sql-statements/) 列有 FTS5。正式站未建立試驗表。現行離線搜尋用一致的文字比對與排序，涵蓋中文片段及跨頁文字，搜尋成本隨可見資料量增加。
3. 在舊版用新增、閱讀、下架、寫作與搜尋產生資料，確認 `settings.value` 是 JSON 文字。下列欄位來自實際讀寫格式，不是從空表推測。

| 舊鍵 | 內容 | 新位置 |
|---|---|---|
| `library:book:<id>`、`library:archive:<id>` | `id,title,description,source,pages,builtin,kind`，學習入口另有 `domain,query`，下架另有 `archived_at` | `library_books` |
| `library:page:<id>:<page>` | 從第 1 頁開始的字串 | `library_pages` |
| `library:mark:<book>:<resident>` | `resident_id,book_id,page,at` | `library_marks` |
| `notebook:<resident>` | `resident_id`、近期作品 `works`、近期查詢 `recent`。作品含 `id,action_id,session,date,title,text`，計算另有 `computation` | 作品進 `works`，查詢仍為近期紀錄。更早的作品須有成功交回的活動紀錄才能補回 |

## 實驗與資料隔離

| 核查 | 驗證方式 |
|---|---|
| 完整分支 | [跨紀元測試](../../../test/epoch-fork.test.mjs)把完整匯出檔放入空白紀元。保存書頁、作品、樣本、教材和三本帳本，連線不複製。副本學習後，原區的備份指紋不變 |
| 隔離與混居 | [配對測試](../../../test/experiment-routes.test.mjs)用同一居民、相同種子、不同教材權限。[分組測試](../../../test/experiments.test.mjs)檢查混居時何時能看到他人的公開推薦，以及選擇、位置和引用的報表 |
| 介面 | [瀏覽器測試](../../../test/ui_experiments.py)在 320 與 1440 像素下建立教材與分組、選歷史樣本、開場，下載後讀回兩種報表 |
| 核准與稽核 | [帳本測試](../../../test/ledgers.test.mjs)與[代跑日誌測試](../../../kit/tests/test_model_audit.py)核對來源、核准、版本及最少必要紀錄。日誌預設關閉，不記完整提問或模型的隱藏推理 |

本機另用 20 本各 32,000 字的讀本查到最後一本末頁的關鍵字。分組容量測試包含 1,000 人次，以及 60 場各 144 席的建場與報表試驗。這些結果不保證正式站在同等人數、長篇記憶或多輪互動下的速度與費用。
