// Criterion D: how fast AEON answers, and how much it sends, once it holds a great deal.
//   node scripts/review.mjs scale [--work folder] [--fresh]
// The data is made by the real engine and kept in the work folder, so a second run only measures.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createAeon } from '../../src/core/aeon.mjs';
import { pasteAnswer } from '../../src/core/paste.mjs';
import { changeResidentMemory, createResident } from '../../src/core/residents.mjs';
import { playRound } from '../../src/core/script-player.mjs';
import { createAssignment } from '../../src/core/tasks.mjs';
import { createWorld, startWorld } from '../../src/core/worlds.mjs';
import { openSqliteStore } from '../../src/store/sqlite.mjs';

const SIZE = { residents: 200, worlds: 50, seated: 40, rounds: 48, reports: 60, alerts: 600, events: 100_000 };
const DAY = 86_400_000;
const PORT = 8817;
const LIMITS = { milliseconds: 300, bytes: 200 * 1024 };

const lesson = (index) => `第 ${index} 條記憶：${'市集的貨不多，早點決定比較好。'.repeat(1 + (index % 5))}`;

async function addResidents(ctx) {
  const ids = [];
  for (let index = 1; index <= SIZE.residents; index += 1) {
    const { resident } = await createResident(ctx, { name: `居民${index}`, persona: '做事謹慎，喜歡先問清楚再決定。' });
    ids.push(resident.id);
    for (let item = 1; item <= (index % 4 ? 12 : 40); item += 1) await changeResidentMemory(ctx, resident.id, 'add', { text: lesson(item), kind: 'lesson', importance: 1 + (item % 10) });
  }
  return ids;
}

const WORLD = {
  freeform: (index) => ({ name: `廣場 ${index}`, template: 'freeform', config: { setting: '一個傍晚的廣場，有幾攤小吃和一個故障的時鐘。' } }),
  harbor: (index) => ({ name: `市集 ${index}`, template: 'harbor', config: { supply: 9 } }),
};

async function addWorlds(ctx, clock, residents) {
  for (let index = 0; index < SIZE.worlds; index += 1) {
    const seated = Array.from({ length: SIZE.seated }, (_, seat) => residents[(index * 7 + seat) % residents.length]);
    const { world_id: id } = await createWorld(ctx, { ...WORLD[index % 5 ? 'freeform' : 'harbor'](index + 1), residents: seated, seed: index + 1, max_rounds: SIZE.rounds + 5 });
    await startWorld(ctx, id);
    for (let round = 0; round < SIZE.rounds; round += 1) {
      clock.now += 60_000;
      await playRound(ctx, id);
    }
    process.stdout.write(`\r世界 ${index + 1}／${SIZE.worlds}`);
  }
  process.stdout.write('\n');
}

async function addReports(ctx, clock, residents) {
  for (let index = 0; index < SIZE.reports; index += 1) {
    clock.now += 60_000;
    const { task_id: id } = await createAssignment(ctx, { title: `報告 ${index + 1}`, brief: '寫一份長報告。', resident_id: residents[index] });
    if (index % 6) await pasteAnswer(ctx, id, { text: JSON.stringify({ summary: `第 ${index + 1} 份的結論。`, content: '內容。'.repeat(30_000) }), ai_label: '聊天 AI' });
  }
}

const addAlerts = (ctx) => ctx.store.commit(Array.from({ length: SIZE.alerts }, (_, index) => {
  const at = new Date(ctx.now() - index * 3_600_000).toISOString();
  const isOpen = index % 30 === 0;
  return { op: 'insert', table: 'alerts', row: { id: `alr_big${index}`, severity: isOpen ? 'warn' : 'info', rule: 'ai_report', summary: `AI 回報：第 ${index} 件事`, detail: { text: '說明。'.repeat(60) }, status: isOpen ? 'open' : 'acked', count: 1, ack_note: isOpen ? null : '看過了', created_at: at, last_at: at, acked_at: isOpen ? null : at } };
}));

async function build(file) {
  const store = openSqliteStore(file);
  const clock = { now: Date.now() - 20 * DAY };
  const ctx = createAeon({ store, now: () => clock.now });
  const residents = await addResidents(ctx);
  await addWorlds(ctx, clock, residents);
  clock.now = Math.max(clock.now, Date.now() - DAY);
  await addReports(ctx, clock, residents);
  await addAlerts(ctx);
  store.close();
}

async function countRows(file) {
  const store = openSqliteStore(file);
  const tables = ['residents', 'worlds', 'events', 'tasks', 'alerts'];
  const counts = Object.fromEntries(await Promise.all(tables.map(async (table) => [table, await store.count(table)])));
  const [world] = await store.list('worlds', { limit: 1 });
  const [task] = await store.list('tasks', { where: { kind: 'assignment', status: 'done' }, limit: 1, columns: ['id'] });
  const [resident] = await store.list('residents', { limit: 1, columns: ['id'] });
  const [latest] = await store.list('events', { where: { world_id: world.id }, order: '-seq', limit: 1, columns: ['seq'] });
  store.close();
  return { counts, world: world.id, task: task.id, resident: resident.id, seq: latest.seq };
}

// What a page asks for again every four seconds, besides GET /api/overview, which every page does.
function pagesOf({ world, task, resident, seq }) {
  const since = new Date(new Date().setHours(0, 0, 0, 0) - 13 * DAY).toISOString();
  const own = `/residents/${resident}`;
  const person = [`${own}?since=${since}`, `${own}/life`];
  return {
    首頁: ['/home'],
    實驗室: ['/lab'],
    居民: ['/eras', `/residents?since=${since}`, '/life'],
    '一位居民：生活': person,
    '一位居民：每一版': [...person, `${own}/versions`],
    '一位居民：心得': [...person, `/lessons?resident=${resident}&status=pending`, `/lessons?resident=${resident}&status=decided`],
    '一位居民：經歷': [...person, `${own}/worlds`, `/tasks?resident=${resident}&status=done`],
    心得: ['/lessons?status=pending'],
    世界: ['/worlds?show=all'],
    一個世界: [`/worlds/${world}`, `/worlds/${world}/events?after=${seq}&limit=500`],
    任務: ['/tasks/board', '/worlds/names'],
    一件任務: [`/tasks/${task}`],
    活動紀錄: ['/activity'],
    '活動紀錄：只看用聊天 AI 貼一次的': ['/activity?who=paste'],
    '活動紀錄：只看介入': ['/activity?who=stepped-in'],
    連線: ['/keys'],
    警示: ['/alerts/board', '/rules', '/aeon/settings'],
  };
}

// Read once, when the page is opened.
const openingsOf = ({ world }) => ({ '一個世界的活動紀錄（第一段）': [`/worlds/${world}/events?after=0&limit=500`], 開世界的表單: ['/templates', '/aeon/settings', '/eras?members=1'] });

const quantile = (values, share) => [...values].sort((left, right) => left - right)[Math.ceil(values.length * share) - 1];

async function ask(url, path_, tag) {
  const started = performance.now();
  const response = await fetch(`${url}/api${path_}`, { headers: tag ? { 'if-none-match': tag } : {} });
  const size = (await response.arrayBuffer()).byteLength;
  return { status: response.status, size, tag: response.headers.get('etag'), milliseconds: performance.now() - started };
}

async function measure(url, name, paths, rounds) {
  const times = [];
  const tags = new Map();
  let first = 0;
  let again = 0;
  for (let round = 0; round < rounds; round += 1) {
    for (const wanted of paths) {
      const answer = await ask(url, wanted, round > 1 ? tags.get(wanted) : null);
      if (answer.status >= 400) throw new Error(`${wanted} 回了 ${answer.status}`);
      tags.set(wanted, answer.tag);
      if (round < 2) times.push(answer.milliseconds);
      if (round === 0) first += answer.size;
      if (round === 2) again += answer.size;
    }
  }
  return { 頁面: name, 請求: paths.length, 第一次KB: Math.round(first / 1024), 沒變化時KB: Math.round(again / 1024), 最慢毫秒: Math.round(quantile(times, 1)) };
}

async function serve(data) {
  const server = spawn(process.execPath, ['scripts/dev.mjs'], { env: { ...process.env, AEON_PORT: String(PORT), AEON_DATA: data, AEON_MODE: '' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await once(server.stdout, 'data');
  return { url: `http://127.0.0.1:${PORT}`, stop: async () => { server.kill(); await once(server, 'exit'); } };
}

export async function measureScale(subject, { work, fresh }) {
  const data = path.join(work, 'scale');
  const file = path.join(data, 'aeon.sqlite');
  if (fresh) rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  if (!existsSync(file)) await build(file);
  const facts = await countRows(file);
  console.log(facts.counts);
  if (facts.counts.events < SIZE.events) throw new Error(`只有 ${facts.counts.events} 筆紀錄，標準是 ${SIZE.events}。`);
  const server = await serve(data);
  try {
    const rows = [];
    for (const [name, paths] of Object.entries({ 每一頁都有: [], ...pagesOf(facts) })) rows.push(await measure(server.url, name, ['/overview', ...paths], 4));
    console.table(rows);
    const once = [];
    for (const [name, paths] of Object.entries(openingsOf(facts))) once.push(await measure(server.url, name, paths, 3));
    console.log('只在打開時讀一次：');
    console.table(once);
    const slow = rows.filter((entry) => entry.最慢毫秒 > LIMITS.milliseconds || entry.第一次KB * 1024 > LIMITS.bytes);
    console.log(slow.length ? `超過標準：${slow.map((entry) => entry.頁面).join('、')}` : '全部在標準內。');
    if (slow.length) process.exitCode = 1;
  } finally {
    await server.stop();
  }
}
