// The whole interface, running without a browser against this AEON: every page with real answers, what is asked and when.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import v8 from 'node:v8';
import { outcomeOf } from '../src/core/outcome.mjs';
import { progressAfter } from '../src/core/progress.mjs';
import { nameOf, openApp } from './whole-app.mjs';

const { base, page, door, asked, settled, all, open, wait, heading, press, alarms, troubles } = await openApp();

const MENU = { overview: '首頁', residents: '居民', worlds: '世界', tasks: '任務', lab: '實驗室', lessons: '心得', alerts: '警示', activity: '活動紀錄', connect: '連線', settings: '設定', guide: '使用說明', glossary: '名詞表' };

async function walk(pages) {
  for (const [address, name] of Object.entries(pages)) {
    await open(`#/${address}`);
    assert.deepEqual([address, heading(), alarms(), troubles()], [address, [name], [], []]);
  }
}

test('every page opens on the first day, when there is nothing yet', () => walk(MENU));

test('a hidden tab asks once a minute for the few numbers in its title, and for everything the moment somebody is back', async () => {
  const look = (isHidden) => { page.hidden = isHidden; page.dispatchEvent(new Event('visibilitychange')); };
  await open('#/overview');
  assert.equal(page.title, '首頁 - AEON｜紀元');
  assert.deepEqual(await wait(4000), ['GET /overview', 'GET /home']);

  look(true);
  await base.must('POST', '/api/aeon/seed-demo');
  const { needs_you: count } = await base.must('GET', '/api/overview');
  assert.deepEqual(await wait(59_999), []);
  assert.deepEqual(await wait(1), ['GET /overview']);
  assert.equal(page.title, `(${count}) 首頁 - AEON｜紀元`);
  assert.deepEqual(await wait(60_000), ['GET /overview']);

  asked.length = 0;
  look(false);
  await settled();
  assert.deepEqual(asked, ['GET /overview', 'GET /home']);
  assert.deepEqual(await wait(4000), ['GET /overview', 'GET /home']);
});

test('every page opens with residents, worlds and entries on it', async () => {
  const { residents } = await base.must('GET', '/api/residents');
  const { worlds } = await base.must('GET', '/api/worlds');
  await walk({
    ...MENU, ...Object.fromEntries(residents.map(({ id, name }) => [`residents/${id}`, name])),
    ...Object.fromEntries(worlds.flatMap(({ id, name }) => [[`worlds/${id}`, name], [`worlds/${id}/report`, '世界的結果']])),
  });
});

test('an address that leads nowhere says so, shows the way back, and the keyboard goes on from there', async () => {
  for (const [address, label, href] of [['nowhere', '回到首頁', '#/overview'], ['residents/res_gone', '回到居民', '#/residents'], ['worlds/wld_gone', '回到世界', '#/worlds'], ['tasks/tsk_gone', '回到任務', '#/tasks'], ['residents/%E6%98', '回到首頁', '#/overview']]) {
    await open(`#/${address}`);
    const [way] = all('main a.btn');
    assert.deepEqual([address, heading().length, nameOf(way), way.getAttribute('href')], [address, 1, label, href]);
    assert.equal(page.activeElement.localName, 'main', address);
  }
});

test('a page that stays open all day keeps nothing of the windows and pages that were closed', async () => {
  const { task: { id } } = await base.must('POST', '/api/tasks', { title: '不做了', brief: '做事。' });
  await base.must('POST', `/api/tasks/${id}/cancel`, {});
  await open('#/tasks');
  const [button] = all('button').map(nameOf).filter((name) => name.startsWith('取消與略過'));
  const held = () => ['Promise', 'Element'].map((kind) => v8.queryObjects(globalThis[kind], { format: 'count' }));
  async function openAndClose(times) {
    for (let count = 0; count < times; count += 1) {
      await press(button);
      all('dialog').at(-1).close();
      await wait(4000);
    }
    return held();
  }
  const before = await openAndClose(5);
  const after = await openAndClose(50);
  for (const [index, name] of ['answers', 'elements'].entries()) assert.ok(after[index] - before[index] < 50, `${after[index] - before[index]} more ${name} are held`);
});

test('a menu closes when another page takes the place of the one it belongs to', async () => {
  const { worlds: [{ id }] } = await base.must('GET', '/api/worlds');
  await open(`#/worlds/${id}`);
  await press('更多');
  await wait(4000);
  assert.equal(all('.menu').length, 1, 'asking again is no reason to close');
  await open('#/overview');
  assert.equal(all('.menu').length, 0);
});

test('an answer from before a command does not undo what the page shows after it', async (t) => {
  const { fetch } = globalThis;
  const line = Promise.withResolvers();
  let isSlow = true;
  t.after(() => { globalThis.fetch = fetch; });
  globalThis.fetch = async (path, options) => {
    const reply = await fetch(path, options);
    if (isSlow && path === '/api/overview') {
      isSlow = false;
      await line.promise;
    }
    return reply;
  };
  const isPaused = () => page.querySelector('.topbar').classList.contains('is-paused');
  await open('#/overview');
  await wait(4000);
  await press('全部暫停');
  await press('全部暫停');
  assert.equal(isPaused(), true);
  line.resolve();
  await settled();
  assert.equal(isPaused(), true);
  await base.must('POST', '/api/aeon/resume');
  await wait(4000);
  assert.equal(isPaused(), false);
});

test('when the session runs out, what is half written waits behind the sign-in, and is sent once somebody presses again', async () => {
  await open('#/tasks?new=1');
  const { elements } = all('dialog form')[0];
  Object.assign(elements.title, { value: '寫到一半' });
  Object.assign(elements.brief, { value: '把下面的重點整理成三句話。' });
  door.isShut = true;
  await wait(4000);
  const cover = page.querySelector('dialog.cover');
  assert.match(cover.textContent, /登入後會回到剛才的畫面/);
  assert.equal(page.title, '登入 - AEON｜紀元');
  assert.equal(page.activeElement, cover.querySelector('[name="password"]'));
  await press('交辦出去');
  assert.equal(all('dialog.cover').length, 1, 'whatever else is refused waits for the same sign-in');
  const count = async () => (await base.must('GET', '/api/tasks/board')).columns.open.tasks.filter(({ title }) => title === '寫到一半').length;
  await press('登入');
  assert.equal(page.querySelector('dialog.cover'), null);
  assert.equal(await count(), 0, 'whoever signed in may be somebody else, or may have done it in another tab');
  assert.match(all('dialog .field-error').map(({ textContent }) => textContent).join(), /還沒有做。請再按一次/);
  await press('交辦出去');
  assert.equal(await count(), 1);
  assert.equal(page.title, '(6) 寫到一半 - AEON｜紀元', 'it was sent, and the page of the new task is open');
});

test('signing in on another tab opens the covered one as well, but losing the line does not', async () => {
  const comeBack = async () => { page.dispatchEvent(new Event('visibilitychange')); await settled(); };
  const isCovered = () => page.querySelector('dialog.cover') !== null;
  door.isShut = true;
  await wait(4000);
  await comeBack();
  assert.equal(isCovered(), true);
  door.isAway = true;
  await comeBack();
  assert.equal(isCovered(), true);
  Object.assign(door, { isShut: false, isAway: false });
  await comeBack();
  assert.equal(isCovered(), false);
});

test('a page that nobody comes back to, and every other tab of somebody who signs out, starts afresh', async () => {
  page.reloads = 0;
  door.isShut = true;
  await wait(4000);
  await wait(10 * 60_000 - 1);
  assert.equal(page.reloads, 0);
  await wait(1);
  assert.equal(page.reloads, 1);
  await press('登入');
  const other = new BroadcastChannel('aeon-signed-out');
  let told = 0;
  other.addEventListener('message', () => { told += 1; });
  await open('#/settings');
  await press('登出');
  assert.deepEqual([told, page.reloads], [1, 2]);
  other.postMessage(true);
  assert.equal(page.reloads, 3);
});

// What somebody decided in a round. The first resident passes and is skipped now and then, the second one always acts.
const didIn = (round, isFirst) => (isFirst && ((round % 10 === 0 && 'skipped') || (round % 3 === 0 && 'passed'))) || 'acted';

// A world of many rounds, written at once: playing them one by one would take minutes.
async function longWorld(residents, rounds) {
  const { world: { id } } = await base.must('POST', '/api/worlds', { name: '很長的世界', template: 'freeform', residents, max_rounds: 500, config: { setting: '車站' } });
  await base.must('POST', `/api/worlds/${id}/start`, {});
  const [waiting, events] = await Promise.all([base.store.list('tasks', { where: { world_id: id } }), base.store.list('events', { where: { world_id: id }, order: 'seq' })]);
  const opened = events.at(-1);
  const tasks = [];
  for (let round = 1; round <= rounds; round += 1) {
    if (round > 1) events.push({ ...opened, round });
    for (const task of waiting) {
      const did = round < rounds && didIn(round, task.resident_id === residents[0]);
      const action = did === 'acted' ? { kind: 'intent', do: `${task.seat} 在第 ${round} 回合做的事` } : { kind: 'pass' };
      tasks.push({ ...task, id: `${task.id}${round}`, round, status: { skipped: 'skipped', false: 'open' }[did] ?? 'done', outcome: did && did !== 'skipped' ? outcomeOf({ action }) : null });
      if (did) events.push({ ...opened, round, kind: 'decision', data: { seat: task.seat, resident_id: task.resident_id, action, forced: did === 'skipped' } });
    }
  }
  const moves = events.map((event, index) => ({ ...event, seq: index + 1, hash: `${id}-${index}` }));
  await base.store.commit([
    { op: 'delete', table: 'tasks', where: { world_id: id } }, { op: 'delete', table: 'events', where: { world_id: id } },
    ...tasks.map((row) => ({ op: 'insert', table: 'tasks', row })), ...moves.map((row) => ({ op: 'insert', table: 'events', row })),
    { op: 'update', table: 'worlds', where: { id }, patch: { round: rounds, progress: progressAfter(null, moves) } },
  ]);
  return id;
}

// Every row of the table that is open beside the page, one part after the other.
async function readAllRows() {
  const rows = [];
  for (;;) {
    rows.push(...all('dialog tbody tr').map((row) => row.children.map(({ textContent }) => textContent)));
    const [forward] = all('dialog [aria-label="下一頁"]');
    if (!forward || forward.getAttribute('aria-disabled')) return rows;
    forward.click();
    await settled();
  }
}

test('every round of a world, and what one resident did in each, can be read however long ago it was', async () => {
  const { residents: [person, other] } = await base.must('GET', '/api/residents');
  const id = await longWorld([person.id, other.id], 120);
  const { world } = await base.must('GET', `/api/worlds/${id}`);
  const latestFirst = Array.from({ length: 120 }, (_, index) => 120 - index);

  await open(`#/worlds/${id}`);
  await press('「很長的世界」的每一回合');
  const counts = await readAllRows();
  assert.deepEqual(counts.map(([round]) => round), latestFirst.map((round) => `第 ${round} 回合`));
  const asCounted = world.progress.rounds.map(([round, , ...numbers]) => [`第 ${round} 回合`, ...numbers.map(String)]);
  assert.deepEqual(counts.slice(0, asCounted.length), asCounted.toReversed(), 'the same numbers as AEON counted itself');
  assert.deepEqual(counts.at(-10), ['第 10 回合', '1', '0', '1']);

  await open(`#/residents/${person.id}?tab=history`);
  const [figure] = all('.track').filter((node) => node.getAttribute('aria-label').startsWith('在很長的世界每回合做了什麼，最近 14 個：'));
  assert.ok(figure.getAttribute('aria-label').endsWith('第 117 回合 先不動，第 118 回合 有行動，第 119 回合 有行動，第 120 回合 還沒決定'));
  assert.equal(figure.closest('a'), null);
  await press(`${person.name}在「很長的世界」的每一回合`);
  const LABEL = { acted: '有行動', passed: '先不動', skipped: '被略過' };
  const own = (await readAllRows()).map(([round, did]) => [round, did]);
  assert.deepEqual(own, latestFirst.map((round) => [`${round}`, round === 120 ? '等 AI 來領' : LABEL[didIn(round, true)]]));
  assert.equal(all('dialog tbody .key').length, all('dialog tbody tr').length, 'with the colours of the chart');
});
