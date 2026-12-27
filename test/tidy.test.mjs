// A tidied memory waits for the admin, whatever else happens, and using it never costs what was learnt meanwhile.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { addResidents, asBeforePieces, openBase, reprint } from './helpers.mjs';

const texts = ({ items }) => items.map(({ text }) => text);
const LIST = [{ text: '先看總價，再決定。', kind: 'skill', importance: 8 }];

async function begin(context, words = ['先看價錢', '要看總價']) {
  const base = openBase(context);
  const [id] = await addResidents(base.ctx, 1, { auto_approve: true });
  const add = (text) => base.must('POST', `/api/residents/${id}/memory/add`, { text });
  for (const text of words) await add(text);
  const now = async () => (await base.must('GET', `/api/residents/${id}`)).memory;
  const assign = async () => (await base.must('POST', '/api/tasks', { title: '整理記憶', brief: '把記憶整理好。', resident_id: id })).task.id;
  const answer = (taskId, report) => base.must('POST', `/api/tasks/${taskId}/paste`, { text: JSON.stringify({ summary: '整理好了', ...report }) });
  const tidy = async (items = LIST) => {
    const taskId = await assign();
    await answer(taskId, { memory_items: items });
    return taskId;
  };
  const review = async (taskId, decision, more = {}) => {
    const version = decision === 'use' && !('base' in more) ? { expected_head_version: (await now()).id } : {};
    return base.admin('POST', `/api/tasks/${taskId}/review`, { decision, ...version, ...more });
  };
  const waiting = async () => (await base.must('GET', '/api/home')).attention.items.filter(({ kind }) => kind === 'memory_tidy').map(({ task_id: task }) => task);
  const seen = async (taskId) => (await base.must('GET', `/api/tasks/${taskId}`)).tidy;
  return { base, id, add, now, assign, answer, tidy, review, waiting, seen };
}

test('using a tidied list requires the exact memory version the admin reviewed', async (context) => {
  const it = await begin(context);
  const task = await it.tidy();
  const { base: old } = await it.seen(task);
  await it.add('看過之後才補的資料');
  const current = await it.now();
  const use = (fields) => it.base.admin('POST', `/api/tasks/${task}/review`, { decision: 'use', ...fields });
  for (const fields of [{}, { expected_head_version: '' }, { expected_head_version: null }]) {
    assert.equal((await use(fields)).status, 422);
  }
  for (const fields of [{ expected_head_version: old }, { base: current.id, expected_head_version: old }, { base: old, expected_head_version: current.id }]) {
    assert.equal((await use(fields)).body.error.code, 'memory_changed');
  }
  assert.deepEqual(await it.now(), current);
  assert.equal((await it.seen(task)).state, 'pending');
  assert.equal((await use({ expected_head_version: current.id, base: current.id })).status, 200);
  assert.equal(texts(await it.now()).at(-1), '看過之後才補的資料');
});

test('a tidied memory asks for the admin until it is used or turned down, however long that takes', async (context) => {
  const it = await begin(context);
  const taskId = await it.tidy();
  await it.add('後來才學到的事');
  for (let index = 0; index < 55; index += 1) await it.answer(await it.assign(), {});
  assert.deepEqual(await it.waiting(), [taskId]);

  assert.equal((await it.review(taskId, 'drop')).status, 200);
  assert.deepEqual(await it.waiting(), []);
  const { task } = await it.base.must('GET', `/api/tasks/${taskId}`);
  assert.deepEqual([task.status, task.review, task.result.report.memory_items.length], ['done', 'dropped', 1], 'the report itself stays');
  assert.equal((await it.base.admin('POST', `/api/tasks/${taskId}/cancel`, {})).body.error.code, 'task_closed');

  assert.equal((await it.review(taskId, 'use')).status, 200, 'the admin may think again');
  assert.equal((await it.review(taskId, 'use')).body.error.code, 'memory_used');
  assert.equal((await it.review(taskId, 'drop')).body.error.code, 'memory_used');
  const plain = await it.assign();
  await it.answer(plain, {});
  assert.equal((await it.review(plain, 'use')).body.error.code, 'nothing_to_review');
});

test('using the list keeps what was learnt or changed after the AI was given the old one', async (context) => {
  const it = await begin(context, ['先看價錢', '要看總價', '錯的事', '雨天人少']);
  const before = (await it.now()).items;
  const taskId = await it.assign();
  const key = await it.base.key();
  await it.base.agent(key, 'next');
  await it.add('新心得');
  await it.base.must('POST', `/api/residents/${it.id}/memory/remove`, { id: before[2].id });
  await it.base.must('POST', `/api/residents/${it.id}/memory/change`, { id: before[1].id, text: '總價要含手續費' });
  const { status } = await it.base.agent(key, 'report', { task_id: taskId, report: { summary: '好了', memory_items: [...LIST, { text: '雨天人少', kind: 'fact', importance: 3 }] } });
  assert.equal(status, 200);

  const plan = await it.seen(taskId);
  assert.deepEqual([plan.state, plan.later.map(({ text }) => text), plan.gone.map(({ text }) => text), plan.in_use, plan.total], ['pending', ['總價要含手續費', '新心得'], ['錯的事'], false, 4]);
  await it.add('看過之後又多一條');
  assert.equal((await it.review(taskId, 'use', { base: plan.base })).body.error.code, 'memory_changed', 'the admin decided on a different list');
  assert.equal((await it.review(taskId, 'use', { base: (await it.seen(taskId)).base })).status, 200);

  const after = await it.now();
  assert.deepEqual(texts(after), ['先看總價，再決定。', '雨天人少', '總價要含手續費', '新心得', '看過之後又多一條']);
  assert.deepEqual(after.items[1], { ...before[3], kind: 'fact', importance: 3 }, 'a memory that was kept keeps its origin');
  assert.deepEqual([after.items[0].source.via, after.items[0].source.task_id], ['ai', taskId]);
  assert.deepEqual((await it.seen(taskId)).state, 'used');
  const { events } = await it.base.must('GET', '/api/aeon/events?kind=memory_edit&limit=500');
  assert.equal(events.at(-1).data.task_id, taskId);
});

// The AI is given a list, somebody changes the memory, and only then the answer comes back.
async function changedMeanwhile(context, words, change, answer) {
  const it = await begin(context, words);
  const taskId = await it.assign();
  const { step, memory_version, profile_version } = await it.base.must('GET', `/api/tasks/${taskId}/prompt`);
  const { items } = await it.now();
  const edit = (kind, body) => it.base.must('POST', `/api/residents/${it.id}/memory/${kind}`, body);
  await change(edit, items);
  await it.base.must('POST', `/api/tasks/${taskId}/paste`, { step, memory_version, profile_version, text: JSON.stringify({ summary: '整理好了', memory_items: answer }) });
  return { ...it, taskId, given: items, plan: await it.seen(taskId) };
}

const read = ({ items }) => items.map(({ text, kind, importance }) => [text, kind, importance]);

test('what the AI had read and left out is shown before the list is used, and any of it can be kept', async (context) => {
  const it = await begin(context, ['先看價錢', '不可以把客戶的電話給別人', '老闆花生過敏']);
  const taskId = await it.tidy([{ text: '先看價錢', kind: 'lesson', importance: 5 }]);
  await it.add('後來才學到的事');
  const { leaving, later, total, base } = await it.seen(taskId);
  assert.deepEqual([texts({ items: leaving }), texts({ items: later }), total], [['不可以把客戶的電話給別人', '老闆花生過敏'], ['後來才學到的事'], 2]);
  assert.deepEqual(Object.keys(leaving[0]).filter((field) => ['id', 'text', 'kind', 'importance'].includes(field)).length, 4);

  const [phone, peanuts] = leaving;
  for (const keep of [[later[0].id], ['made-up'], [phone.id, 'made-up']]) {
    assert.equal((await it.review(taskId, 'use', { base, keep })).body.error.code, 'memory_changed', 'only what was asked about can be kept');
  }
  assert.equal((await it.review(taskId, 'use', { base, keep: [peanuts.id] })).status, 200);
  const { items } = await it.now();
  assert.deepEqual(texts({ items }), ['先看價錢', '老闆花生過敏', '後來才學到的事']);
  assert.deepEqual(items[1], peanuts, 'as it was, and with where it came from');
});

test('a kind or an importance changed meanwhile is shown beside the list, and counts unless the admin says otherwise', async (context) => {
  const answer = [{ text: '雨天人少', kind: 'lesson', importance: 5 }];
  const weigh = (edit, [first]) => edit('change', { id: first.id, kind: 'fact', importance: 10 });
  const it = await changedMeanwhile(context, ['雨天人少'], weigh, answer);
  assert.deepEqual(it.plan.conflicts, [{ line: 1, now: { text: '雨天人少', kind: 'fact', importance: 10 }, tidied: answer[0] }]);
  assert.equal(it.plan.in_use, false);
  await it.review(it.taskId, 'use', { base: it.plan.base });
  assert.deepEqual(read(await it.now()), [['雨天人少', 'fact', 10]], 'nobody chose the list, so the change stays');

  const other = await changedMeanwhile(context, ['雨天人少'], weigh, answer);
  assert.equal((await other.review(other.taskId, 'use', { from_list: [2] })).body.error.code, 'memory_changed', 'there is no such line to choose');
  assert.equal((await other.review(other.taskId, 'use', { from_list: [1] })).status, 200);
  assert.deepEqual([read(await other.now()), (await other.now()).items[0].id], [[['雨天人少', 'lesson', 5]], other.given[0].id]);
});

test('a list that brings back old words leaves one memory, the one that was chosen', async (context) => {
  const answer = [{ text: '雨天人少' }, { text: '先看價錢' }, { text: '全新的一條' }];
  const change = async (edit, [rain, price]) => {
    await edit('change', { id: rain.id, text: '晴天人多' });
    await edit('remove', { id: price.id });
    await edit('add', { text: '全新的一條', importance: 9 });
  };
  const it = await changedMeanwhile(context, ['雨天人少', '先看價錢'], change, answer);
  assert.deepEqual(it.plan.conflicts.map(({ line, now, tidied }) => [line, now?.text, now?.importance, tidied.text]), [[1, '晴天人多', 5, '雨天人少'], [2, undefined, undefined, '先看價錢'], [3, '全新的一條', 9, '全新的一條']]);
  assert.deepEqual([it.plan.later, it.plan.gone, it.plan.total], [[], [], 2]);
  await it.review(it.taskId, 'use');
  assert.deepEqual(read(await it.now()), [['晴天人多', 'lesson', 5], ['全新的一條', 'lesson', 9]]);

  const other = await changedMeanwhile(context, ['雨天人少', '先看價錢'], change, answer);
  await other.review(other.taskId, 'use', { from_list: [1, 2, 3] });
  const { items } = await other.now();
  assert.deepEqual(read({ items }), [['雨天人少', 'lesson', 5], ['先看價錢', 'lesson', 5], ['全新的一條', 'lesson', 5]]);
  assert.deepEqual(items.slice(0, 2).map(({ id }) => id), other.given.map(({ id }) => id), 'what comes back is what it was');
});

test('old and new words of one memory in the same list never become two with one name', async (context) => {
  const it = await changedMeanwhile(context, ['雨天人少'], (edit, [first]) => edit('change', { id: first.id, text: '晴天人多' }), [{ text: '雨天人少' }, { text: '晴天人多' }, { text: '晴天人多' }]);
  assert.deepEqual(it.plan.conflicts.map(({ line, now }) => [line, now]), [[1, null]], 'the second line is what it says today');
  await it.review(it.taskId, 'use', { from_list: [1] });
  const { items } = await it.now();
  assert.deepEqual(texts({ items }), ['雨天人少', '晴天人多', '晴天人多']);
  assert.equal(new Set(items.map(({ id }) => id)).size, 3);
});

test('a list made from a newer memory goes on waiting, and an older one says that another was used', async (context) => {
  const it = await begin(context);
  const older = await it.tidy([{ text: '較早的清單' }]);
  await it.add('後來加的');
  const newer = await it.tidy([{ text: '較新的清單' }]);
  await it.review(older, 'use');
  assert.deepEqual(await it.waiting(), [newer], 'nobody has decided about this one');
  assert.deepEqual((await it.seen(newer)).later.map(({ text }) => text), ['較早的清單'], 'and using it takes nothing back');

  const other = await begin(context);
  const [first, second] = [await other.tidy([{ text: '甲寫的' }]), await other.tidy([{ text: '乙寫的' }])];
  await other.review(second, 'use');
  assert.deepEqual([await other.waiting(), (await other.seen(first)).state], [[], 'replaced']);
  const elsewhere = openBase(context);
  await elsewhere.must('POST', '/api/aeon/import', { backup: await other.base.must('GET', '/api/aeon/export') });
  assert.equal((await elsewhere.must('GET', `/api/tasks/${first}`)).tidy.state, 'replaced', 'a backup brings the answer along');
  assert.equal((await other.review(first, 'use')).status, 200, 'the admin may still prefer it');
});

test('a change of kind or importance alone still counts as a different memory', async (context) => {
  const it = await begin(context, ['先看價錢']);
  const same = await it.tidy([{ text: '先看價錢', kind: 'lesson', importance: 5 }]);
  assert.equal((await it.seen(same)).in_use, true);
  const other = await it.tidy([{ text: '先看價錢', kind: 'skill', importance: 9 }]);
  assert.equal((await it.seen(other)).in_use, false);
  assert.equal((await it.review(other, 'use')).status, 200);
  assert.deepEqual([(await it.now()).items[0].kind, (await it.now()).items[0].importance], ['skill', 9]);
  assert.deepEqual(await it.waiting(), [], 'the older list was written for a memory that is gone');
});

test('a list that would not fit says so before the admin tries', async (context) => {
  const it = await begin(context, []);
  await it.base.must('POST', '/api/aeon/settings', { memory_limit: 5 });
  const taskId = await it.tidy(Array.from({ length: 5 }, (_, index) => ({ text: `整理 ${index}` })));
  await it.add('新的');
  const { total, limit, fits } = await it.seen(taskId);
  assert.deepEqual([total, limit, fits], [6, 5, false]);
  assert.equal((await it.review(taskId, 'use')).body.error.code, 'memory_full');
  await it.base.must('POST', `/api/residents/${it.id}/retire`, {});
  assert.deepEqual(await it.waiting(), [], 'nobody is left to remember it');
});

// Both ways old data comes in: a database file that is opened again, and a backup from before.
test('lists from before this was written down still wait, unless the memory has moved on', async (context) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'aeon-tidy-'));
  const file = path.join(folder, 'aeon.sqlite');
  context.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const it = await begin(context);
  const old = await it.tidy();
  await it.add('後來的事');
  const waiting = await it.tidy();
  const backup = await asBeforePieces(it.base, await it.base.must('GET', '/api/aeon/export'));

  const store = openSqliteStore(file);
  for (const table of ['residents', 'memory_versions', 'tasks']) await store.commit(backup.tables[table].map((row) => ({ op: 'insert', table, row })));
  store.close();
  const db = new DatabaseSync(file);
  db.exec('DROP INDEX task_review; ALTER TABLE tasks DROP COLUMN review; ALTER TABLE tasks DROP COLUMN profile_version; PRAGMA user_version = 0');
  db.close();
  const reopened = openSqliteStore(file);
  const states = Object.fromEntries((await reopened.list('tasks')).map(({ id, review }) => [id, review]));
  reopened.close();
  assert.deepEqual(states, { [old]: null, [waiting]: 'pending' });

  for (const task of backup.tables.tasks) for (const column of ['review', 'profile_version']) delete task[column];
  await reprint(backup);
  const other = openBase(context);
  await other.must('POST', '/api/aeon/import', { backup });
  const { attention } = await other.must('GET', '/api/home');
  assert.deepEqual(attention.items.filter(({ kind }) => kind === 'memory_tidy').map(({ task_id: id }) => id), [waiting]);
  assert.equal((await other.must('GET', `/api/tasks/${old}`)).tidy.state, 'unknown');
});

test('a backup cannot bring in a decision or a list that makes no sense', async (context) => {
  const it = await begin(context);
  await it.tidy();
  const backup = await it.base.must('GET', '/api/aeon/export');
  for (const spoil of [(task) => { task.review = 'later'; }, (task) => { task.result.report.memory_items = '清單'; }, (task) => { task.result.report.memory_items = [{ text: 3 }]; }]) {
    const wrong = structuredClone(backup);
    spoil(wrong.tables.tasks[0]);
    await reprint(wrong);
    assert.equal((await openBase(context).admin('POST', '/api/aeon/import', { backup: wrong })).body.error.code, 'invalid_backup');
  }
});
