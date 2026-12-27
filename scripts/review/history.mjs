// What happened in AEON before a beginner came. It is written by AEON's own functions, under a clock that starts in the
// past, before the server opens the data. A place with a history behaves differently from an empty one.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pauseWhenUnattended, raiseAlert } from '../../src/core/alerts.mjs';
import { createKey } from '../../src/core/invite.mjs';
import { createResident } from '../../src/core/residents.mjs';
import { transact } from '../../src/core/tx.mjs';
import { createWorld, startWorld } from '../../src/core/worlds.mjs';
import { createAeon } from '../../src/core/aeon.mjs';
import { pasteAnswer } from '../../src/core/paste.mjs';
import { createAssignment } from '../../src/core/tasks.mjs';
import { openSqliteStore } from '../../src/store/sqlite.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const MARKETS = ['春節市集', '元宵市集', '清明市集', '端午市集', '中元市集', '中秋市集', '重陽市集', '冬至市集'];
const TOPICS = ['收支整理', '攤位安排', '天氣準備', '志工排班', '回饋整理'];
const sayings = ['整體順利，只有少數幾攤反映動線太窄。', '下午的人潮比上午多，收攤時間可以再晚一點。', '備用的帳篷不夠，下次要多準備兩頂。'];

// The one that has to be found again. It has a beginning, numbers, a quote that looks like an answer, and an end.
export const WANTED = {
  title: '端午市集的收支整理',
  content: `端午市集收支整理（共兩天）

收入：攤位費 24 攤，每攤 800 元，共 19,200 元；贊助 6,000 元。合計 25,200 元。
支出：場地 9,000 元、帳篷 7,350 元、清潔 2,400 元、保險 1,180 元、茶水 865 元。合計 20,795 元。
結餘：4,405 元，留作中秋市集的準備金。

有一位攤主的留言值得記下來，原文是 {"summary": "下次想租兩格"}，我照抄，沒有改。

提醒：帳篷的報價比去年多了 1,150 元，下次請至少問三家再決定。
（整理到這裡為止，沒有省略。）`,
};

async function report(ctx, { title, content, summary }) {
  const { task_id: id } = await createAssignment(ctx, { title, brief: `請整理${title}。` });
  await pasteAnswer(ctx, id, { text: JSON.stringify({ summary, content }), ai_label: '聊天 AI' });
}

// Finished work, oldest first, with the wanted report somewhere near the beginning.
async function addReports({ ctx, clock }, count) {
  for (let index = 0; index < count; index += 1) {
    clock.now += Math.floor((20 * DAY) / count);
    const market = MARKETS[index % MARKETS.length];
    const topic = TOPICS[Math.floor(index / MARKETS.length) % TOPICS.length];
    const title = `${market}的${topic}`;
    if (index === 14) await report(ctx, { ...WANTED, summary: '收入 25,200 元，支出 20,795 元，結餘 4,405 元。' });
    else await report(ctx, { title: title === WANTED.title ? `${market}的其他支出` : title, summary: sayings[index % 3], content: `${title}第 ${index + 1} 份：${sayings.join('')}` });
  }
}

// Alerts somebody has looked at long ago.
const addOldAlerts = ({ ctx, clock }, count) => ctx.store.commit(Array.from({ length: count }, (_, index) => {
  const at = new Date(clock.now - (index + 1) * HOUR / 2).toISOString();
  const text = `倉庫的 AI 回報：第 ${count - index} 次盤點的數量對不上，已經重新算過。`;
  return { op: 'insert', table: 'alerts', row: { id: `alr_old${index}`, severity: 'warn', rule: 'ai_report', summary: text, detail: {}, status: 'acked', count: 1, ack_note: '看過了', created_at: at, last_at: at, acked_at: at } };
}));

// Set up the business incident directly. AEON handles this synthetic alert and its clock normally.
async function stoppedMarketAt({ ctx, clock }) {
  const residents = [];
  for (const [name, persona] of [['阿澤', '急性子'], ['春美', '精打細算'], ['老梁', '樂於助人']]) {
    residents.push((await createResident(ctx, { name, persona })).resident.id);
  }
  const { world_id } = await createWorld(ctx, { name: '河口市集', template: 'harbor', residents, max_rounds: 5 });
  await startWorld(ctx, world_id);
  const { key } = await createKey(ctx, { label: '外包廠商的 AI', scope: { type: 'resident', world_id, resident_id: residents[0] } });
  const [other] = await ctx.store.list('tasks', { where: { world_id, resident_id: residents[1] } });
  await transact(ctx, (tx) => raiseAlert(tx, { rule: 'cross_seat_access', world_id, key_id: key.id, task_id: other.id,
    summary: `連線「外包廠商的 AI」只能扮演阿澤，卻想處理別人的任務「${other.title}」。` }));
  clock.now += HOUR;
  await pauseWhenUnattended(ctx);
}

export async function writeHistory(data, { reports = 0, alerts = 0, stoppedMarket = false }) {
  mkdirSync(data, { recursive: true });
  const store = openSqliteStore(path.join(data, 'aeon.sqlite'));
  const clock = { now: Date.now() - 21 * DAY };
  const past = { ctx: createAeon({ store, now: () => clock.now }), clock };
  try {
    await addReports(past, reports);
    if (alerts) await addOldAlerts(past, alerts);
    if (stoppedMarket) await stoppedMarketAt(past);
  } finally {
    store.close();
  }
}
