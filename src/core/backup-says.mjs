// Why a backup is not taken, in the words a person reads. Whoever finds a reason throws it, and nothing was replaced.
export class Unsound extends Error {}

export const SAYS = {
  notOurs: '這不是紀元匯出的備份檔。',
  newer: '它來自比較新的紀元。請先把這裡的紀元更新到同一版，再放回來。',
  format: '備份內容與格式不符。',
  incomplete: '內容不完整，或來自不同的版本。',
  cutOff: '檔案不完整，可能沒有下載完。請重新匯出，或換一份檔案。',
  broken: '檔案損壞了，或是在匯出後被改過。',
  changed: '檔案在匯出後被改過。',
  tooLong: '有一筆內容太長，這裡放不進去。',
  rows: '內容不合規則，沒有還原任何資料。',
  log: '活動紀錄前後接不起來。',
  district: '街區同時最多幾位和活動紀錄對不起來，沒有還原任何資料。',
  given: 'AI 收到的內容前後不符，沒有還原任何資料。',
  lives: '居民的生活經歷或研究副本前後對不起來，沒有還原任何資料。',
  world: (name) => `世界「${String(name).slice(0, 60)}」的內容不合規則，沒有還原任何資料。`,
};

export function ensure(isSound, says = SAYS.rows) {
  if (!isSound) throw new Unsound(says);
}
