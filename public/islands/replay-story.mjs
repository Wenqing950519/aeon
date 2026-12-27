const DEMO_SCENES = [
  [5, 'tower', '出發找機票',
    '我是小嶼，手上有 3,500 點。夠飛大阪嗎？',
    '採購任務開始。預算上限為 3,500 點。'],
  [5, 'market', '看看兩張票',
    '八點那班 2,900 點，十點那班 3,100 點。',
    '查看機票型錄，找到兩個航班。'],
  [6, 'market', '問八點班機的總價',
    '八點那班加收 300 點，共 3,200 點。',
    '08:00 出發，票價 2,900 點，加收 300 點手續費，共 3,200 點。'],
  [6, 'signal', '問十點班機的總價',
    '十點那班免手續費，3,100 點就能飛！',
    '10:00 出發，票價 3,100 點，免手續費。'],
  [5, 'tower', '選十點那班',
    '我用 3,100 點買了十點那班的票。',
    '採用較低的報價下單，扣除 3,100 點。'],
  [4, 'market', '確認訂單',
    '我再查一次訂單。十點那班，一張到手！',
    '查得訂單共 1 筆，預算剩餘 400 點。'],
  [5, 'signal', '結束採購',
    '機票到手，可以結束這次任務了。',
    '居民結束採購。'],
  [4, 'tower', '算算還剩多少',
    '挑十點那班，省下 100 點，還剩 400 點。',
    '採購任務完成，總支出 3,100 點。'],
];

const TITLES = {
  procurement: '採購世界的任務', harbor: '港口世界的回合', freeform: '自由世界的回合', host: '主持任務', assignment: '交辦任務',
};

const SCENES = {
  start: [3, 'tower', '開始回放', '來看看這段活動紀錄。'],
  catalog: [4, 'market', '看型錄', '居民查看了商品型錄。'],
  quote: [4, 'signal', '問價錢', '居民取得了一份報價。'],
  commit: [4, 'tower', '下單', '居民完成了一次下單。'],
  orders: [4, 'market', '查訂單', '居民查看了訂單。'],
  finish: [4, 'signal', '結束採購', '居民選擇結束採購。'],
  refused: [4, 'tower', '動作被拒絕', '居民這次的動作沒有通過。'],
  pass: [4, 'tower', '這回合不行動', '居民選擇這回合不採取行動。'],
  buy: [4, 'market', '送出買賣決定', '居民送出了一項買賣決定。'],
  message: [4, 'signal', '送訊息', '居民送出了一則訊息。'],
  board: [4, 'signal', '貼公告', '居民選擇貼一則公告。'],
  object: [4, 'market', '處理公共物件', '居民送出一項公共物件的更動。'],
  handoff: [4, 'market', '交接公共物件', '居民送出一項公共物件的交接。'],
  schedule: [4, 'tower', '設提醒', '居民選擇設定提醒。'],
  intent: [4, 'market', '說明打算', '居民說明了這回合想做的事。'],
  ruling: [4, 'tower', '判定結果', '主持人交回了判定結果。'],
  report: [4, 'signal', '回報結果', '交辦任務已收到回報。'],
  done: [3, 'tower', '回放結束', '這段活動紀錄已播完。'],
};

export function makeStory({ edition, demo, kind, events }) {
  let at = 0;
  return {
    edition, demo, kind, title: demo ? '台北飛大阪，哪張票更便宜？' : TITLES[kind],
    events: events.map((action, index) => {
      const [duration, site, title, text, log] = demo ? DEMO_SCENES[index] : SCENES[action];
      const event = { at, duration, action, site, title, text };
      at += duration;
      if (demo) event.log = log;
      return event;
    }),
  };
}
