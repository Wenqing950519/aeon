// Criteria D and E: many AIs at the same moment. First up to fifty of them hand in together (hand-in.mjs). Then all of
// them ask for work at once, hand it in without thinking, and take a resident for a step of daily life in between, until
// one round of a world with 144 residents and of four small worlds is over. Then the data is searched for work that was
// given out twice, done twice, or not done.
//   node scripts/review.mjs crowd [together|local|online] [--times 10,50,144] [--away 0] [--from commit] [--work folder]
// times: how many AIs. away: how many milliseconds the online database is away from the program, for each question.
// from: an earlier AEON instead of this one, to compare with.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { openOnlineDatabases } from './d1.mjs';
import { handInTogether } from './hand-in.mjs';
import { openOnlineAeon } from './online.mjs';
import { startAeon } from './server.mjs';
import { copyAt } from './workspace.mjs';

const PORT = 8857;
const RESIDENTS = 200;
const TRIES = 30; // An AI that is told to wait a second does so, but not forever.
const WORLDS = [
  { name: '大市集', template: 'harbor', config: { supply: 60 }, seats: 144 },
  { name: '小市集', template: 'harbor', config: { supply: 4 }, seats: 14 },
  { name: '廣場', template: 'freeform', config: { setting: '一個傍晚的廣場。' }, seats: 14 },
  { name: '採購一', template: 'procurement', config: {}, seats: 14 },
  { name: '採購二', template: 'procurement', config: {}, seats: 14 },
];

const DECIDE = {
  harbor: () => ({ kind: 'buy', quantity: 1 }),
  freeform: () => ({ kind: 'intent', do: '先看看四周。', say: '大家好。' }),
  procurement: (step) => (step === 1 ? { kind: 'catalog', category: 'cloud' } : { kind: 'finish', note: '這次先不買。' }),
};

const identify = ({ resident_id, run_id, generation, revision }) => ({ resident_id, run_id, generation, base_revision: revision });
const quantile = (values, share) => values.toSorted((left, right) => left - right)[Math.ceil(values.length * share) - 1];

// Notes how long every request took, and how often AEON said that too many were writing.
function openStopwatch() {
  const times = new Map();
  const busy = new Map();
  const failures = [];
  const add = (map, name, value) => map.set(name, [...map.get(name) ?? [], value]);
  return {
    failures,
    async ask(name, call) {
      for (let attempt = 1; ; attempt += 1) {
        const started = performance.now();
        try {
          const answer = await call();
          add(times, name, performance.now() - started);
          return answer;
        } catch (error) {
          add(times, name, performance.now() - started);
          if (error.code === 'busy') add(busy, name, 1);
          if (error.code !== 'busy' || attempt === TRIES) throw error;
          await wait(1000); // 'Wait a second and send the same request again.'
        }
      }
    },
    table: () => [...times].map(([name, list]) => ({
      請求: name, 次數: list.length, 中位數毫秒: Math.round(quantile(list, 0.5)), 第95百分位毫秒: Math.round(quantile(list, 0.95)), 最慢毫秒: Math.round(quantile(list, 1)),
      太多人在寫入: busy.get(name)?.length ?? 0,
    })),
  };
}

async function setTheScene({ api }, most) {
  await api('POST', '/rules', { rate: { enabled: false } }); // An AI that thinks before it answers never comes near it.
  const profiles = Array.from({ length: RESIDENTS }, (_, index) => ({ name: `居民${index + 1}`, training: ['市集的貨不多，早點決定比較好。'] }));
  const { members } = await api('POST', '/eras/living/import', { profiles, version: 1 });
  const ids = members.map(({ id }) => id);
  await api('POST', '/life', { residents: ids, enabled: true, grant: 20 });
  const visitors = [];
  for (let index = 1; index <= most; index += 1) {
    const [work, life] = await Promise.all(['all', 'life'].map((type) => api('POST', '/keys', { label: `第 ${index} 個 AI`, scope: { type } })));
    visitors.push({ index, work: work.secret, life: life.secret });
  }
  return { ids, visitors };
}

async function openWorlds({ api }, ids) {
  const worlds = [];
  let taken = 0;
  for (const { name, template, config, seats } of WORLDS) {
    const { world: { id } } = await api('POST', '/worlds', { name, template, config, residents: ids.slice(taken, taken + seats), max_rounds: 5, mode: 'manual' });
    await api('POST', `/worlds/${id}/start`, {});
    worlds.push({ id, name, template, seats });
    taken += seats;
  }
  return worlds;
}

// One AI from the moment it connects until there is nothing left for it.
function visit({ agent }, { index, work, life }, { ask, given, lived }) {
  async function decide({ task: { id }, world, next_step: first }) {
    for (let step = first ?? 1; ; step += 1) {
      const { done } = await ask('交決定', () => agent(work, 'act', { task_id: id, ...(first ? { step } : {}), action: DECIDE[world.template](step) }));
      if (done) return;
    }
  }
  async function workUntilNothingIsLeft() {
    for (let packet = await ask('領任務', () => agent(work, 'next')); packet.task; packet = await ask('領任務', () => agent(work, 'next'))) {
      const { id, kind } = packet.task;
      given.set(id, [...given.get(id) ?? [], index]);
      if (kind === 'host') await ask('交主持的結果', () => agent(work, 'report', { task_id: id, report: { public: '大家都到齊了。' } }));
      else await decide(packet);
    }
  }
  async function live() {
    const packet = await ask('居民活動：領', () => agent(life, 'life_next', { request_id: `r${Date.now()}`, max_steps: 1 }));
    if (!packet.resident_id) throw new Error(`no resident: ${packet.status}`);
    const action = { action_id: `a${Date.now()}`, kind: 'read', source: 'roster', intent: '什麼時候有人？', reason: '想先問清楚。' };
    const chosen = await ask('居民活動：選', () => agent(life, 'life_prepare', { ...identify(packet), ...action }));
    const receipt = await ask('居民活動：存', () => agent(life, 'life_commit', { ...identify(chosen), action_id: action.action_id, result: { open_question: '明天誰會在？' } }));
    lived.push(`${packet.resident_id} ${action.action_id}`);
    await ask('居民活動：離開', () => agent(life, 'life_yield', identify(receipt)));
  }
  // Every fourth one begins with a step of daily life, so both go on at the same time.
  return index % 4 ? workUntilNothingIsLeft().then(live) : live().then(workUntilNothingIsLeft);
}

// A page that somebody has open meanwhile.
async function look({ api }, world, { ask, state }) {
  while (!state.over) {
    await ask('旁邊開著的頁面更新一次', () => Promise.all([api('GET', '/overview'), api('GET', `/worlds/${world}`)]));
    await wait(1000);
  }
}

// What is wrong in one world after its round: every resident has decided, and nobody twice.
async function examineWorld({ api }, { id, name, template, seats }) {
  const record = await api('GET', `/worlds/${id}/export`);
  const { summary, confirmed } = await api('POST', '/verify', record);
  const last = record.events.filter(({ kind, data }) => (template === 'procurement' ? kind === 'step' && data.done : kind === 'decision'));
  const times = Map.groupBy(last, ({ data }) => data.seat);
  return [
    ...(confirmed ? [] : [`${name}：${summary}`]),
    ...(times.size === seats ? [] : [`${name}：${seats} 位裡只有 ${times.size} 位做了決定`]),
    ...[...times].filter(([, list]) => list.length > 1).map(([seat]) => `${name}：${seat} 決定了兩次`),
  ];
}

async function crowd(aeon, { ids, visitors }, count) {
  const worlds = await openWorlds(aeon, ids);
  const watch = openStopwatch();
  const state = { over: false };
  const [given, lived] = [new Map(), []];
  const looking = look(aeon, worlds[0].id, { ask: watch.ask, state });
  const started = performance.now();
  const note = { ask: watch.ask, given, lived };
  await Promise.all(visitors.slice(0, count).map((ai) => visit(aeon, ai, note).catch((error) => watch.failures.push(`第 ${ai.index} 個 AI：${error.message}`))));
  const seconds = (performance.now() - started) / 1000;
  state.over = true;
  await looking;

  const unfinished = (await Promise.all(worlds.map(({ id }) => aeon.api('GET', `/worlds/${id}`)))).flatMap(({ tasks }) => tasks);
  const problems = [];
  for (const world of worlds) problems.push(...await examineWorld(aeon, world));
  const { tables } = await aeon.api('GET', '/aeon/export');
  const kept = new Set(tables.life_actions.filter(({ committed_at: at }) => at).map(({ resident_id: resident, action_id: action }) => `${resident} ${action}`));
  problems.push(...lived.filter((step) => !kept.has(step)).map((step) => `說存好了卻找不到的一步：${step}`));
  const settling = performance.now();
  await aeon.api('POST', `/worlds/${worlds[0].id}/settle`, {});
  const settled = Math.round(performance.now() - settling);
  for (const { id, template } of worlds) if (template !== 'procurement') await aeon.api('POST', `/worlds/${id}/finish`, {});
  return {
    AI: count, 全部做完秒: Number(seconds.toFixed(1)), 請求: watch.table(), 大世界結算毫秒: settled,
    給了兩個AI的任務: [...given.values()].filter((list) => new Set(list).size > 1).length, 沒做完的任務: unfinished.length,
    居民活動存好的步數: lived.length, 沒能做完的AI: watch.failures, 資料裡的問題: problems,
  };
}

async function measureAt(aeon, sizes, show) {
  const scene = await setTheScene(aeon, Math.max(...sizes));
  const results = [];
  for (const size of sizes) {
    results.push(await crowd(aeon, scene, size));
    show(results.at(-1));
  }
  return results;
}

function show({ 請求, ...facts }) {
  console.log(facts);
  console.table(請求);
}

async function onThisComputer({ work, program, name }, measure) {
  const aeon = await startAeon({ data: path.join(work, 'data', name), port: PORT, program });
  return measure(aeon).finally(() => aeon.stop());
}

async function online({ program, away }, measure) {
  const trips = [];
  const { engine, databases, stop } = await openOnlineDatabases(['DB'], { away, took: (milliseconds) => trips.push(milliseconds) });
  const 結果 = await openOnlineAeon(databases.DB, program).then(measure).finally(stop);
  return { 引擎: engine, 每趟多等的毫秒: away, 每趟實際花的毫秒: { 中位數: Number(quantile(trips, 0.5).toFixed(1)), 第95百分位: Number(quantile(trips, 0.95).toFixed(1)) }, 結果 };
}

export async function measureCrowd(subject, { work: root, times = '10,50,144', away = '0', from }) {
  const work = path.join(root, 'crowd');
  rmSync(path.join(work, 'data'), { recursive: true, force: true });
  for (const name of ['hand-in', 'rounds']) mkdirSync(path.join(work, 'data', name), { recursive: true });
  const program = from ? copyAt(path.join(work, 'old', 'aeon'), from) : '.';
  const rounds = (aeon) => measureAt(aeon, times.split(',').map(Number), show);
  const parts = {
    together: ['同一刻交回', () => onThisComputer({ work, program, name: 'hand-in' }, (aeon) => handInTogether(aeon, (row) => console.log(JSON.stringify(row))))],
    local: ['自己的電腦', () => onThisComputer({ work, program, name: 'rounds' }, rounds)],
    online: ['線上', () => online({ program, away: Number(away) }, rounds)],
  };
  const results = { at: new Date().toISOString(), 版本: from ?? '目前的程式' };
  for (const [name, [label, measure]] of Object.entries(parts)) {
    if (subject && subject !== name) continue;
    results[label] = await measure();
    writeFileSync(path.join(work, 'crowd.json'), `${JSON.stringify(results, null, 1)}\n`);
  }
}
