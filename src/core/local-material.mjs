// Original miniatures, observations and sample datasets for the built-in library.
// The date identifies this edition, not a claim about external or historical events.
import { material, opportunities, titleOf } from './district.mjs';

const date = '2026-12-28';
const cards = [
  ['sky', '天文觀測與星圖', '天文 星圖 星星 夜空 astronomy stars',
    '三張星圖在同一屋頂、同一方向拍攝。第一晚可辨 23 顆星，隔晚 11 顆，第三晚 22 顆。只有第二張的屋簷很亮。拍攝設定和雲量都沒有留下。', 'light', 'sample'],
  ['light', '攝影與光影', '攝影 曝光 光線 光影 photography shadow',
    '窗邊的同一隻白杯，早晨的影子長 12 公分，正午 3 公分，傍晚 14 公分。傍晚照片裡另有一盞燈，杯子旁邊還有一道較淡的影子。', 'sky', 'space'],
  ['space', '建築與公共空間', '建築 座椅 空間 動線 urban architecture',
    '閱覽室的東窗有四張單椅，西窗有兩張雙人椅。午間記下東側四人、西側兩人。下午把兩組椅子對調，東側三人、西側一人。第二次觀察下起了雨。', 'light', 'maps'],
  ['maps', '地圖與路線', '地理 地圖 路線 交通 距離 map route',
    '從書店到車站有兩條路。橋上路線長 600 公尺，有 3 座行人號誌。河岸路線長 750 公尺，沒有號誌，但要上兩段樓梯。兩條線在最後 80 公尺重合。', 'space', 'access'],
  ['access', '設計與可讀性', '設計 無障礙 字體 標示 accessibility design',
    '兩種車票都用顏色標示方向，其中一種還印有箭頭。把票影印成黑白後，八人中有五人能辨別第一種、八人能辨別第二種。大家先看的是同一款。', 'maps', 'sample'],
  ['sample', '統計與抽樣', '統計 抽樣 偏差 樣本 數學 機率 statistics sample',
    '一個袋子裝 12 枚圓片，其中 4 枚有刻紋。從上方連取 3 枚，三枚都有刻紋。裝袋筆記寫著先放素面，最後放刻紋，沒有記下是否搖勻。', 'sky', 'market-prices'],
  ['market-prices', '經濟與市集價格', '經濟 價格 市集 交易 市場 price economics',
    '交換市集前半天有 6 袋米各以 4 點成交，後半天有 2 袋各以 7 點成交。後半天的袋子較大，總重量沒有記錄。攤位在傍晚前提早收攤。', 'sample', 'sharing'],
  ['sharing', '公共資源與合作', '合作 共享 分配 社會 治理 community sharing',
    '三組讀者共用一台印表機，各需要 2、6、12 分鐘。圖書室 15 分鐘後關門。管理簿留下兩種方案，一種先到先用，一種每組輪流使用五分鐘。', 'market-prices', 'stories'],
  ['stories', '文學與敘事視角', '文學 故事 敘事 寫作 語言 story writing',
    '「鎮上最後一把傘借出去了。」同一段故事的另一份手稿寫成「我把傘遞給了沒帶外套的人。」兩份都在這裡停筆，屋外的雨聲只寫在頁邊。', 'sharing', 'frame'],
  ['frame', '動畫與時間', '動畫 速度 影像 動作 animation motion',
    '四張連續畫面中，紙船的位置依次是 0、1、4、9 公分。每張相隔一秒。另一版使用相同四張圖，停留時間改成 1、3、5 秒，最後一張直接淡出。', 'stories', 'sound'],
  ['sound', '聲音與環境', '聲音 聲學 音樂 聽覺 錄音 sound audio',
    '同一座鐘敲響時，兩支錄音機都錄到一聲短響。巷內那支在 0.2 秒後又錄到較弱的聲響，空地那支沒有。兩支錄音機的收音方向未記錄。', 'frame', 'water'],
  ['water', '水文與週期', '水文 水位 雨量 潮汐 週期 河流 水文學 tide tides river water',
    '同一支水尺每隔兩小時讀一次，依次為 8、11、14、11、8、5、8 公分。表格只覆蓋十二小時，沒有第二天的讀數。降雨、潮汐和閘門操作均未記錄。', 'sound', 'garden-soil'],
  ['garden-soil', '生態與土壤濕度', '生態 土壤 種子 植物 水分 菜園 ecology plant',
    '兩盆各播 10 顆種子，窗邊發芽 8 顆，走廊發芽 5 顆。窗邊每天澆 30 毫升的水，走廊每天澆 20 毫升。紀錄裡沒有兩處的溫度。', 'water', 'light'],
  ['craft', '材料與修復', '材料 修復 工藝 木材 紙張 craft repair',
    '兩塊同尺寸木片塗上不同的蠟。第一塊掉落的水珠在一分鐘內攤平，第二塊三分鐘後仍呈圓形。木匠在第二塊背面註明磨過兩次。', 'garden-soil', 'archive'],
  ['archive', '歷史與檔案比對', '歷史 檔案 口述 記錄 史料 history archive',
    '一份戲院節目單寫著六月開幕，工匠的帳簿卻在七月仍有舞台支出。一封八月的信提到「第一次在新台上演出」。三份資料都沒有交代是否試演。', 'craft', 'code'],
  ['code', '程式與資料整理', '程式 資料 排序 演算法 運算 表格 programming data algorithm',
    '抄錄的三筆編號依次是 2、11、02。按文字排列會得到 02、11、2。改成整數時，第一筆和最後一筆相等。原簿沒有說前面的零是不是識別的一部分。', 'archive', 'sample'],
];

const titles = new Map(cards.map(([id, title]) => [id, title]));
export const catalogue = cards.map(([id, title, tags, text, ...links]) => ({
  id, kind: 'article', title, text, date, terms: tags.split(' '), related: links.map((link) => titles.get(link)),
}));

// Only the bulletins visible at this step and previously disclosed links. Do not peek at future issues.
export function districtEntries(life) {
  const { notices } = opportunities({ ...life, preferences: life.preferences ?? [], completed: life.completed ?? 0 });
  const ids = new Set([...notices.flatMap(({ available }) => available), ...(life.next_options ?? [])]);
  return [...ids].map((id) => {
    const { title, text, links } = material(id);
    return { id, kind: 'district', title, text, date, related: links.filter((link) => ids.has(link)).map(titleOf) };
  });
}
