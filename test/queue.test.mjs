// The list of tasks: every task stays in reach, the numbers count all of them, and long reports stay out of it.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { hashOf } from '../src/core/canonical.mjs';
import { importAeon } from '../src/core/backup.mjs';
import { outcomeOf } from '../src/core/outcome.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { ORIGIN, addResidents, openBase, reprint, runningWorld } from './helpers.mjs';

const HOUR = 3_600_000;
const iso = (base, hours = 0) => new Date(base.clock.now + hours * HOUR).toISOString();

const assign = async (base, title, more) => (await base.must('POST', '/api/tasks', { title, brief: '寫一段話。', ...more })).task.id;
const answer = (base, id, report, more) => base.must('POST', `/api/tasks/${id}/paste`, { text: JSON.stringify(report), ...more });

// Finished long ago or just now, without going through two hundred commands.
const finished = (base, index, more) => ({
  id: `tsk_old${String(index).padStart(3, '0')}`, kind: 'assignment', round: 0, title: `舊任務 ${index}`, brief: '寫一段話。', status: 'done', attempts: 1, expiries: 0,
  done_by: 'paste', done_via: 'paste', result: { report: { summary: `結論 ${index}`, content: '' } }, outcome: outcomeOf({ report: { summary: `結論 ${index}` } }),
  created_at: iso(base, -index), updated_at: iso(base, -index), ...more,
});
const insert = (base, rows) => base.store.commit(rows.map((row) => ({ op: 'insert', table: 'tasks', row })));

test('a task that waits stays in reach however many were finished since', async (context) => {
  const base = openBase(context);
  const waiting = await assign(base, '最早交辦的');
  await insert(base, Array.from({ length: 230 }, (_, index) => finished(base, index + 1)));
  const { columns, stats } = await base.must('GET', '/api/tasks/board');
  assert.deepEqual(columns.open.tasks.map(({ id }) => id), [waiting]);
  assert.deepEqual([columns.open.total, columns.claimed.total, columns.done.total, columns.done.tasks.length], [1, 0, 230, 50]);
  assert.equal(columns.done.tasks[0].title, '舊任務 1');
  assert.deepEqual([stats.unfinished, stats.finished, stats.closed, stats.returned], [{ assignment: 1 }, { paste: 230 }, 0, 0]);
  assert.equal(Object.values(stats.hours).reduce((sum, count) => sum + count, 0), 230);
  assert.equal(stats.hours[iso(base, -5).slice(0, 13)], 1);

  // The last page, and one past the end after tasks were taken off the list.
  const { columns: { done } } = await base.must('GET', '/api/tasks/board?done=200');
  assert.deepEqual([done.from, done.tasks.length, done.tasks.at(-1).title], [200, 30, '舊任務 230']);
  assert.equal((await base.must('GET', '/api/tasks/board?done=5000')).columns.done.from, 200);
  const { tasks, total } = await base.must('GET', '/api/tasks?status=done&limit=3&from=2');
  assert.deepEqual([tasks.map(({ title }) => title), total], [['舊任務 3', '舊任務 4', '舊任務 5'], 230]);
});

test('the numbers follow the filters, and only count the last two weeks per hour', async (context) => {
  const base = openBase(context);
  const { id: world } = await runningWorld(base, 2, { template: 'harbor' });
  await base.must('POST', `/api/worlds/${world}/demo-round`, {});
  await assign(base, '整理');
  await insert(base, [finished(base, 1, { done_by: 'key_gone', done_via: null }), finished(base, 24 * 15), finished(base, 2, { status: 'cancelled', done_by: null, done_via: null, result: null, outcome: null })]);
  const read = async (query) => (await base.must('GET', `/api/tasks/board${query}`));
  const all = await read('');
  const turn = await base.store.count('tasks', { status: 'open', kind: 'turn' });
  assert.ok(turn > 0);
  assert.deepEqual([all.stats.unfinished, all.stats.finished, all.stats.closed], [{ turn, assignment: 1 }, { script: 2, paste: 1, ai: 1 }, 1]);
  assert.equal(Object.values(all.stats.hours).reduce((sum, count) => sum + count, 0), 3);
  const here = await read(`?world=${world}`);
  assert.deepEqual([here.stats.unfinished, here.stats.finished, here.columns.done.total], [{ turn }, { script: 2 }, 2]);
  const written = await read('?kind=assignment');
  assert.deepEqual([written.columns.open.total, written.columns.done.total, written.stats.finished], [1, 2, { paste: 1, ai: 1 }]);
  assert.equal((await read(`?world=${world}&kind=assignment`)).columns.done.total, 0);
});

test('a task that is called off belongs to nobody any more, however it came to that', async (context) => {
  const base = openBase(context);
  const key = await base.key();
  const [resident] = await addResidents(base.ctx, 1);
  // Each makes a task and says how it ends without an answer.
  const ways = {
    'called off by hand': async () => [await assign(base, '查資料'), (id) => base.must('POST', `/api/tasks/${id}/cancel`)],
    'its resident retires': async () => [await assign(base, '寫日記', { resident_id: resident }), () => base.must('POST', `/api/residents/${resident}/retire`)],
    async 'its world ends'() {
      const { id: world } = await runningWorld(base, 1, { template: 'harbor' });
      return [(await base.store.get('tasks', { world_id: world })).id, () => base.must('POST', `/api/worlds/${world}/finish`)];
    },
  };
  for (const [way, make] of Object.entries(ways)) {
    const [id, end] = await make();
    const shown = async () => {
      const { task } = await base.must('GET', `/api/tasks/${id}`);
      const { tasks } = await base.must('GET', '/api/tasks');
      return [task, tasks.find((row) => row.id === id)].map(({ status, held_by: holder, lease_until: until }) => [status, holder?.label ?? null, until]);
    };
    assert.equal((await base.agent(key, 'next')).body.task.id, id, way);
    const held = ['claimed', '測試鑰匙', iso(base, 1 / 3)];
    assert.deepEqual(await shown(), [held, held], way);
    await end(id);
    const over = ['cancelled', null, null];
    assert.deepEqual(await shown(), [over, over], `${way}: no AI and no deadline beside it, on its own page and in the list`);
  }
});

test('a list brings one short line of what came back, never the report itself', async (context) => {
  const base = openBase(context);
  const { id: world } = await runningWorld(base, 2, { template: 'harbor' });
  const { id: turn } = await base.store.get('tasks', { status: 'open' });
  await base.must('POST', `/api/tasks/${turn}/paste`, { text: '{"kind":"message","to":"s02","topic":"help"}' });
  const { id: shop } = await runningWorld(base, 1, { template: 'procurement' });
  const buying = await base.store.get('tasks', { world_id: shop });
  await base.must('POST', `/api/tasks/${buying.id}/paste`, { text: '{"kind":"orders"}' });
  const long = await assign(base, '長報告');
  await answer(base, long, { summary: `開頭${'長'.repeat(900)}`, content: '內容'.repeat(40_000) });
  const text = JSON.stringify(await base.must('GET', '/api/tasks/board'));
  assert.ok(text.length < 8000, `${text.length} characters for four tasks`);
  const { tasks } = await base.must('GET', '/api/tasks');
  const row = (id) => tasks.find((task) => task.id === id);
  assert.deepEqual([row(turn).outcome, row(turn).people.s02.name], [{ action: { kind: 'message', to: 's02', topic: 'help' } }, '居民2']);
  assert.deepEqual(row(buying.id).outcome, { steps: 1 });
  assert.equal(row(long).outcome.text, `開頭${'長'.repeat(158)}`);
  assert.ok(tasks.every((task) => !['result', 'brief', 'packet'].some((field) => field in task)));
  assert.equal(row(turn).world_name, '測試世界');
  assert.match(row(turn).resident_color, /^#/);

  // The page of the task has all of it, and the fingerprint AEON keeps for itself is not part of it.
  const { task } = await base.must('GET', `/api/tasks/${long}`);
  assert.equal(task.result.report.content.length, 80_000);
  assert.deepEqual(Object.keys(task.result), ['report']);
  assert.ok(JSON.stringify(await base.store.get('tasks', { id: long })).length < 90_000, 'the report is stored once');
  assert.equal((await base.must('GET', `/api/worlds/${world}`)).tasks[0].kind, 'turn');
});

test('the same report again is recognised, whether AEON kept its fingerprint or the older copy', async (context) => {
  const base = openBase(context);
  const key = await base.key();
  const work = async () => {
    const id = await assign(base, '寫報告');
    await base.agent(key, 'next');
    return id;
  };
  const report = { summary: '好了', content: '內容' };
  const send = (id, body) => base.agent(key, 'report', { task_id: id, report: body });
  const id = await work();
  assert.equal((await send(id, report)).status, 200);
  assert.deepEqual([(await send(id, report)).body.replayed, (await send(id, { ...report, content: '別的' })).body.error.code], [true, 'already_submitted']);
  const stored = await base.store.get('tasks', { id });
  assert.equal(stored.result.sent_hash, await hashOf(report));
  await base.store.commit([{ op: 'update', table: 'tasks', where: { id }, patch: { result: { report, sent: report } } }]);
  assert.deepEqual([(await send(id, report)).body.replayed, (await send(id, { summary: '好了' })).body.error.code], [true, 'already_submitted']);

  const pasted = await assign(base, '貼回來的');
  await answer(base, pasted, report);
  assert.equal((await answer(base, pasted, report)).replayed, true);
  assert.equal((await base.admin('POST', `/api/tasks/${pasted}/paste`, { text: '{"summary":"改口"}' })).body.error.code, 'already_submitted');
});

test('a backup from before the short line was kept gets it back', async (context) => {
  const base = openBase(context);
  await answer(base, await assign(base, '報告'), { summary: '三句結論', content: '內容' });
  const backup = await base.must('GET', '/api/aeon/export');
  assert.ok(!('changes' in backup.tables), 'the mark of the last change belongs to this copy, not to its contents');
  for (const task of backup.tables.tasks) delete task.outcome;
  const other = openBase(context);
  await importAeon(other.ctx, { backup: await reprint(backup) });
  assert.deepEqual((await other.must('GET', '/api/tasks')).tasks[0].outcome, { text: '三句結論' });
});

test('a database from before the short line was kept gains the same lines', (context) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'aeon-lines-'));
  context.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5 }));
  const file = path.join(directory, 'aeon.sqlite');
  openSqliteStore(file).close();
  const results = [
    null, { report: { summary: `甲${'乙😀'.repeat(200)}`, content: '' }, sent: {} }, { action: { kind: 'message', to: 's02', topic: 'help' }, packet: { view: {} } },
    { steps: [{ action: {}, observation: {} }, { action: {}, observation: {} }], ended: null }, { steps: [], ended: null }, { ruling: { public: '下雨了。', notes: '濕' } }, { report: { content: '沒有摘要' } },
  ];
  const old = new DatabaseSync(file);
  old.exec('ALTER TABLE tasks DROP COLUMN outcome; PRAGMA user_version = 0');
  const insert = old.prepare("INSERT INTO tasks (id, kind, round, title, brief, status, attempts, expiries, result, created_at, updated_at) VALUES (?, 'assignment', 0, '', '', 'done', 1, 0, ?, '', '')");
  results.forEach((result, index) => insert.run(`tsk_${index}`, JSON.stringify(result)));
  old.close();
  openSqliteStore(file).close();
  const reader = new DatabaseSync(file);
  const lines = reader.prepare('SELECT outcome FROM tasks ORDER BY id').all().map(({ outcome }) => outcome);
  reader.close();
  assert.deepEqual(lines, results.map(outcomeOf));
});

test('a page that asks again while nothing happened gets nothing sent and costs next to nothing', async (context) => {
  const base = openBase(context);
  await assign(base, '等著的');
  const ask = (path, tag) => base.handle(new Request(ORIGIN + path, { headers: tag ? { 'if-none-match': tag } : {} }));
  const first = await ask('/api/tasks/board');
  const tag = first.headers.get('etag');
  const seen = await first.json();
  let reads = 0;
  for (const name of ['list', 'get', 'count', 'countBy', 'readAll']) {
    const original = base.store[name];
    base.store[name] = (...args) => { reads += 1; return original(...args); };
  }
  const again = await ask('/api/tasks/board', tag);
  assert.deepEqual([again.status, await again.text(), again.headers.get('etag')], [304, '', tag]);
  assert.ok(reads <= 6, `${reads} reads to find out that nothing happened`);
  assert.equal((await ask('/api/tasks/board', `W/${tag}`)).status, 304, 'a network in between may mark the tag as weak');
  assert.equal((await ask('/api/tasks/board?world=wld_other', tag)).status, 200, 'another question has another answer');

  // Something changed that this page does not show: the answer is worked out again, but not sent.
  await base.must('POST', '/api/aeon/settings', { lease_minutes: 25 });
  const quiet = await ask('/api/tasks/board', tag);
  assert.equal(quiet.status, 304);
  assert.notEqual(quiet.headers.get('etag'), tag);
  assert.equal((await ask('/api/tasks/board', quiet.headers.get('etag'))).status, 304);

  await assign(base, '新來的');
  const changed = await ask('/api/tasks/board', quiet.headers.get('etag'));
  assert.equal(changed.status, 200);
  assert.equal((await changed.json()).columns.open.total, seen.columns.open.total + 1);
});

test('what only time changes is noticed too', async (context) => {
  const base = openBase(context);
  const { key } = await base.must('POST', '/api/keys', { label: '一天', scope: { type: 'all' }, days: 1 });
  const ask = (tag) => base.handle(new Request(`${ORIGIN}/api/keys`, { headers: tag ? { 'if-none-match': tag } : {} }));
  const tag = (await ask()).headers.get('etag');
  base.clock.minutes(24 * 60 + 1);
  const later = await ask(tag);
  assert.equal(later.status, 200);
  assert.equal((await later.json()).keys.find(({ id }) => id === key.id).status, 'expired');
});
