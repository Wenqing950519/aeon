// Criterion D: one world with as many residents as there can be, round after round until no more are allowed. At several
// sizes every question about it is asked with no more memory than the online version has.
//   node scripts/review.mjs largest [--times 1000] [--fresh] [--work folder]          times: rounds
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAeon } from '../../src/core/aeon.mjs';
import { createResident } from '../../src/core/residents.mjs';
import { playRound } from '../../src/core/script-player.mjs';
import { createWorld, startWorld } from '../../src/core/worlds.mjs';
import { openSqliteStore } from '../../src/store/sqlite.mjs';
import { MAX_SEATS } from '../../src/templates/shape.mjs';

const ONLINE_MEMORY = 128; // MB, https://developers.cloudflare.com/workers/platform/limits/
const LONGEST_VALUE = 2_000_000; // Bytes in one column of one row, https://developers.cloudflare.com/d1/platform/limits/
const LOOK_AT = [10, 50, 100, 200, 300, 500, 750, 1000];
const TEMPLATES = { harbor: { supply: 60 }, freeform: { setting: '一個傍晚的廣場，有幾攤小吃和一個故障的時鐘。' } };
const ASKER = fileURLToPath(new URL('largest-ask.mjs', import.meta.url));

const inMegabytes = (bytes) => Math.round(bytes / 1024 / 102.4) / 10;

function askWithin(memory, file, wanted, program = '.') {
  const { status, stdout, stderr } = spawnSync(process.execPath, [`--max-old-space-size=${memory}`, ASKER, file, wanted], { cwd: program, encoding: 'utf8', maxBuffer: 1024 * 1024 });
  if (status === 0) return JSON.parse(stdout);
  return { failed: /heap out of memory|Allocation failed/.test(stderr) ? `超過 ${memory} MB` : stderr.trim().split('\n').at(-1).slice(0, 200) };
}

const QUESTIONS = {
  世界頁: '', 活動紀錄的第一段: '/events?after=0&limit=500', 結果: '/report', 決定的表格: '/decisions', 紀錄檔: '/export',
};

function look(file, id) {
  return Object.fromEntries(Object.entries(QUESTIONS).map(([name, end]) => {
    const { failed, status, bytes, seconds, cpu, memory } = askWithin(ONLINE_MEMORY, file, `/worlds/${id}${end}`);
    return [name, failed ?? (status === 200 ? { MB: inMegabytes(bytes), 秒: Number(seconds.toFixed(2)), CPU秒: Number(cpu.toFixed(2)), 記憶體MB: inMegabytes(memory) } : `回了 ${status}`)];
  }));
}

async function begin(ctx, template) {
  const ids = [];
  for (let index = 1; index <= MAX_SEATS; index += 1) ids.push((await createResident(ctx, { name: `居民${index}`, persona: '做事謹慎，喜歡先問清楚再決定。' })).resident.id);
  const { world_id: id } = await createWorld(ctx, { name: '最大的世界', template, config: TEMPLATES[template], residents: ids, seed: 7, max_rounds: 1000 });
  await startWorld(ctx, id);
  return id;
}

// The files stay, so an earlier or a later AEON can be asked the same.
async function grow(work, template, rounds) {
  const file = path.join(work, `${template}.sqlite`);
  const store = openSqliteStore(file);
  const clock = { now: Date.now() - 1000 * 60_000 };
  const ctx = createAeon({ store, now: () => clock.now });
  const [known] = await store.list('worlds', { limit: 1, columns: ['id'] });
  const id = known?.id ?? await begin(ctx, template);
  const { round, status } = await store.get('worlds', { id });
  const results = [];
  for (let settled = status === 'running' ? round - 1 : round; ; settled += 1) {
    if (LOOK_AT.includes(settled)) {
      await store.settle();
      const { state } = await store.get('worlds', { id });
      const size = Buffer.byteLength(JSON.stringify(state));
      results.push({ template, 回合: settled, 紀錄筆數: await store.count('events', { world_id: id }), 世界現況MB: inMegabytes(size), 線上存得下: size <= LONGEST_VALUE, ...look(file, id) });
      console.log(JSON.stringify(results.at(-1)));
    }
    if (settled >= rounds) break;
    clock.now += 60_000;
    await playRound(ctx, id);
  }
  store.close();
  return results;
}

export async function measureLargest(subject, { work: root, times = '1000', fresh }) {
  const work = path.join(root, 'largest');
  if (fresh) rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const report = path.join(work, 'largest.json');
  const results = existsSync(report) ? JSON.parse(readFileSync(report, 'utf8')).results : [];
  for (const template of Object.keys(TEMPLATES)) {
    results.push(...await grow(work, template, Number(times)));
    writeFileSync(report, `${JSON.stringify({ at: new Date().toISOString(), 記憶體上限MB: ONLINE_MEMORY, results }, null, 1)}\n`);
  }
}
