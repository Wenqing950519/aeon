# 群島觀測站

一個可以公開展示的動畫頁：把紀元裡已完成的任務，演成三座島上的活動。船、觀測設備和海面會動，島上的動線、地點和播放時間是演出示意，不是真的位置。

## 觀看

啟動紀元後，打開 http://127.0.0.1:8800/islands.html 。這裡只播最新一件已完成的任務。觀眾可以暫停、拖曳進度、調整速度，或點「活動紀錄」看去識別的摘要。這些操作只影響播放。頁面開在前景時每十秒檢查一次，收到新版會等這輪播完再換，短暫失聯時保留上次的回放。

管理員在「實驗室」頁下方也看得到「紀元群島」，按「展開」可看更多活動。它約每四秒更新，顯示等待、已領取、已完成的任務數，以及最近的任務活動。

## 本機接法與離線檔

第一行啟動紀元。要讓剛完成的任務接到回放，另外開一個視窗執行第二行，並讓它開著。啟動時改過資料位置的話，換成那個資料夾裡的 `aeon.sqlite`。

```powershell
npm.cmd run dev
node scripts/islands-export.mjs --source .local/aeon.sqlite --watch
```

接著到「任務」[交辦一件任務](guide.md#交辦一件任務)，AI 交回之後就會播放。轉檔程式只讀不寫紀元的資料，每秒檢查是否有新的已完成任務，並更新 `public/islands/latest.json`。公開檔只含版本、示範標記、任務種類和預先定義的活動名稱。居民姓名、原始識別碼、時間、價格、回覆與記憶都留在紀元。

打包需要 Python 3。在專案資料夾執行下列指令後，可直接用瀏覽器開啟 `test-results/islands-demo/AEON-Islands.html`。同資料夾的 `AEON-Islands.zip` 可解壓到靜態網站，由 `index.html` 進入。兩份都只含示範資料。

```powershell
npm.cmd install
npm.cmd run build:islands
```

群島展示在本機運作，正式站的展示與資料更新仍待串接和部署。正式環境需在受信任的位置讀取已完成的活動，把同樣的公開摘要寫到可更新的儲存空間，再讓公開頁讀取該摘要。部署包裡的靜態檔案在雲端執行期間無法自行改寫。

## 重建場景

從原下載包取出 `AEON-Islands.blend`，放在下列位置。第一行請填這台電腦上 Blender 的執行檔路徑。兩條指令分別重建 `public/islands/art/world.bin` 與 `public/islands/art/islands.webp`，後者是備用底圖。

```powershell
$islandBlender = 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe'
& $islandBlender --background --factory-startup --disable-autoexec -t 6 --python-exit-code 1 test-results/island-work/kit/AEON-Islands.blend --python art/islands/export_world.py
& $islandBlender --background --factory-startup --disable-autoexec -t 6 --python-exit-code 1 test-results/island-work/kit/AEON-Islands.blend --python art/islands/render_fallback.py
```
