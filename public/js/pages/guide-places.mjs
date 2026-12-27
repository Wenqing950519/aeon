// The pages that the guide sends a person to. Where its text says 到「設定」, the name becomes a link to that page.
export const PLACES = {
  首頁: '/overview', 居民: '/residents', 圖書館: '/library', 連線: '/connect', 世界: '/worlds', 任務: '/tasks', 實驗室: '/lab', 分組實驗: '/experiments', 警示: '/alerts', 活動紀錄: '/activity', 設定: '/settings', 名詞表: '/glossary',
};
const PLACE = new RegExp(`(?<=[到的]「)(${Object.keys(PLACES).join('|')})(?=」)`);

// The text in parts: every second one is the name of a page.
export const splitPlaces = (text) => text.split(PLACE);
