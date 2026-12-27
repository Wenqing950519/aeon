// Changing what a resident remembers: one item at a time, never at the cost of what somebody else just did, and never
// past the limit by one door while another keeps it shut.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryHash } from '../src/core/memory.mjs';
import { addResidents, openBase, reprint } from './helpers.mjs';

const texts = ({ items }) => items.map(({ text }) => text);

async function withMemory(context, words, options = {}) {
  const base = openBase(context);
  const [id] = await addResidents(base.ctx, 1, options);
  const change = (kind, body) => base.admin('POST', `/api/residents/${id}/memory/${kind}`, body);
  const now = async () => (await base.must('GET', `/api/residents/${id}`)).memory;
  for (const text of words) assert.equal((await change('add', { text })).status, 200);
  return { base, id, change, now };
}

async function lessonFor({ base, id }, text) {
  const { task } = await base.must('POST', '/api/tasks', { title: '任務', brief: '做點事', resident_id: id });
  const { lesson } = await base.must('POST', `/api/tasks/${task.id}/paste`, { text: JSON.stringify({ summary: '好了', lesson: text }) });
  return lesson.id;
}

test('taking out one memory leaves a lesson approved in the meantime alone', async (context) => {
  const it = await withMemory(context, ['錯的', '要留']);
  const seen = await it.now();
  await it.base.must('POST', `/api/lessons/${await lessonFor(it, '新心得')}/review`, { decision: 'approve' });
  assert.equal((await it.change('remove', { id: seen.items[0].id, base: seen.id })).status, 200);
  assert.deepEqual(texts(await it.now()), ['要留', '新心得']);
});

test('one memory can be reworded, and somebody else\'s newer wording is never overwritten', async (context) => {
  const { change, now } = await withMemory(context, ['甲', '乙']);
  const seen = await now();
  const [first, second] = seen.items;
  const reworded = await change('change', { id: first.id, text: '甲，改過', importance: 9, base: seen.id });
  assert.deepEqual(reworded.body.memory.items[0], { ...first, text: '甲，改過', importance: 9 });
  assert.equal((await change('change', { id: first.id, text: '晚了一步', base: seen.id })).body.error.code, 'memory_changed');
  assert.equal((await change('remove', { id: first.id, base: seen.id })).body.error.code, 'memory_changed');
  assert.equal((await change('change', { id: second.id, text: '乙，改過', base: seen.id })).status, 200, 'the other one was not touched since');
  assert.equal((await change('remove', { id: 'mem_gone' })).body.error.code, 'memory_gone');
  assert.deepEqual(texts(await now()), ['甲，改過', '乙，改過']);
});

test('new words for a memory leave its date, its kind and its weight as they were', async (context) => {
  const it = await withMemory(context, []);
  const { body: { memory: { items: [first] } } } = await it.change('add', { text: '先問價再買。', kind: 'skill', importance: 8 });
  it.base.clock.minutes(3 * 24 * 60);
  const { body: { memory: reworded } } = await it.change('change', { id: first.id, text: '先問清楚價錢，再買。' });
  assert.deepEqual(reworded.items, [{ ...first, text: '先問清楚價錢，再買。' }]);
  const { body: { memory: rewritten } } = await it.change('edit', { items: [{ id: first.id, text: '問價，再買。' }], base: reworded.id });
  assert.deepEqual(rewritten.items, [{ ...first, text: '問價，再買。' }], 'the same when the whole list is written anew');
});

test('a memory that was taken out comes back as it was, beside whatever was written since', async (context) => {
  const it = await withMemory(context, ['要留']);
  await it.base.must('POST', `/api/lessons/${await lessonFor(it, '先問價再買。')}/review`, { decision: 'approve' });
  const { items: [, taken] } = await it.now();
  await it.change('remove', { id: taken.id });
  await it.change('add', { text: '後來的' });

  const { versions } = await it.base.must('GET', `/api/residents/${it.id}/versions`);
  const { parent_id: before, changes: { first: [change] } } = versions[1];
  assert.deepEqual(change, { kind: 'removed', text: '先問價再買。', id: taken.id }, 'the list of changes says what to put back');
  const back = await it.change('back', { id: change.id, version_id: before });
  assert.deepEqual(back.body.memory.items.at(-1), taken, 'with its kind, its weight and where it came from');
  assert.deepEqual(texts(await it.now()), ['要留', '後來的', '先問價再買。']);

  const { seq } = await it.now();
  assert.equal((await it.change('back', { id: taken.id, version_id: before })).status, 200, 'a second click asks for nothing new');
  assert.equal((await it.now()).seq, seq);
  assert.equal((await it.change('back', { id: 'mem_never', version_id: before })).body.error.code, 'memory_gone');
});

// A memory in which two items share one id, as an earlier AEON could leave it behind. Resolves to its version.
async function sharedId({ base, id, now }) {
  const { id: parent, seq, items: [first] } = await now();
  const items = [first, { ...first, text: '乙' }, { ...first, id: `${first.id}_2`, text: '丙' }];
  const version = { id: `mv_shared_${seq}`, resident_id: id, seq: seq + 1, parent_id: parent, reason: 'edit', note: null, created_at: new Date(base.ctx.now()).toISOString(), items };
  await base.store.commit([
    { op: 'insert', table: 'memory_versions', row: { ...version, hash: await memoryHash(version) } },
    { op: 'update', table: 'residents', where: { id }, patch: { head_version: version.id } },
  ]);
  return version;
}

const idsOf = ({ items }) => items.map(({ id }) => id);

test('two items of an older memory with one id are changed and taken out one at a time', async (context) => {
  const it = await withMemory(context, ['甲']);
  await sharedId(it);
  const seen = await it.now();
  assert.deepEqual([texts(seen), new Set(idsOf(seen)).size], [['甲', '乙', '丙'], 3]);
  assert.deepEqual(idsOf(await it.now()), idsOf(seen), 'every reading gives the same names');
  await it.change('change', { id: seen.items[1].id, text: '乙，改過', base: seen.id });
  assert.deepEqual(texts(await it.now()), ['甲', '乙，改過', '丙']);
  assert.equal((await it.change('remove', { id: seen.items[1].id, base: seen.id })).body.error.code, 'memory_changed');
  await it.change('remove', { id: seen.items[1].id });
  assert.deepEqual(await it.now().then(({ items }) => items), [seen.items[0], seen.items[2]]);
  const { versions: [removed, , shared] } = await it.base.must('GET', `/api/residents/${it.id}/versions`);
  assert.deepEqual([removed.changes.first, shared.changes.first.map(({ kind, text }) => [kind, text])], [[{ kind: 'removed', text: '乙，改過', id: seen.items[1].id }], [['added', '乙'], ['added', '丙']]]);
  await it.change('back', { id: seen.items[1].id, version_id: seen.id });
  assert.deepEqual(texts(await it.now()), ['甲', '丙', '乙']);
});

test('no way of writing a memory leaves two items with one id', async (context) => {
  const it = await withMemory(context, ['甲']);
  const { id: shared } = await sharedId(it);
  const stored = async () => idsOf(await it.base.store.get('memory_versions', { id: (await it.now()).id }));
  const isSound = async (why) => assert.equal(new Set(await stored()).size, 3, why);
  await it.change('reset', {});
  await it.change('restore', { version_id: shared });
  await isSound('an older version came back');
  const { items, id: base } = await it.now();
  await it.change('edit', { items: [items[0], items[0], items[0]], base });
  await isSound('a whole new list named one of them three times');

  await sharedId(it);
  const backup = await it.base.must('GET', '/api/aeon/export');
  await reprint(backup);
  const other = openBase(context);
  await other.must('POST', '/api/aeon/import', { backup });
  const [, second] = (await other.must('GET', `/api/residents/${it.id}`)).memory.items;
  await other.must('POST', `/api/residents/${it.id}/memory/remove`, { id: second.id });
  assert.deepEqual(texts((await other.must('GET', `/api/residents/${it.id}`)).memory), ['甲', '丙'], 'a file with two of them is read the same way');
});

test('a whole new list has to say which version it replaces', async (context) => {
  const { change, now } = await withMemory(context, ['甲']);
  const { id: base } = await now();
  await change('add', { text: '乙' });
  assert.equal((await change('edit', { items: [{ text: '丙' }] })).body.error.code, 'invalid_input');
  assert.equal((await change('edit', { items: [{ text: '丙' }], base })).body.error.code, 'memory_changed');
  assert.equal((await change('edit', { items: [{ text: '丙' }], base: (await now()).id })).status, 200);
  assert.deepEqual(texts(await now()), ['丙']);
});

test('every way of adding stops at the same limit, and a memory past it can still be made smaller', async (context) => {
  const it = await withMemory(context, ['一', '二', '三', '四', '五', '六']);
  await it.base.must('POST', '/api/aeon/settings', { memory_limit: 5 });
  const lesson = await lessonFor(it, '新心得');
  const seen = await it.now();
  const [first, second, third] = seen.items;
  const full = async (answer) => assert.equal((await answer).body.error.code, 'memory_full');
  await full(it.change('add', { text: '七' }));
  await full(it.base.admin('POST', `/api/lessons/${lesson}/review`, { decision: 'approve' }));
  await full(it.change('edit', { items: Array.from({ length: 7 }, () => ({ text: '滿' })), base: seen.id }));
  assert.equal((await it.change('change', { id: first.id, text: '一，改過' })).status, 200);
  assert.equal((await it.change('remove', { id: second.id })).status, 200);
  await full(it.change('add', { text: '七' }));
  await it.change('remove', { id: first.id });
  assert.equal((await it.base.admin('POST', `/api/lessons/${lesson}/review`, { decision: 'approve' })).status, 200, 'the lesson waited and now fits');
  assert.deepEqual(texts(await it.now()), ['三', '四', '五', '六', '新心得']);
  await it.change('remove', { id: third.id });
  await it.change('add', { text: '補上' });
  await full(it.change('back', { id: third.id, version_id: seen.id }));
  assert.equal((await it.change('restore', { version_id: seen.id })).status, 200, 'an earlier version can always be brought back');
});

test('a memory of more than 200 items, made before there was one limit, can be put right', async (context) => {
  const { base, id, change, now } = await withMemory(context, []);
  const items = Array.from({ length: 202 }, (_, index) => ({ id: `mem_${index}`, text: `第 ${index} 條`, kind: 'lesson', importance: 5, source: { via: 'admin' }, added: '2026-12-26T08:00:00.000Z' }));
  const resident = await base.store.get('residents', { id });
  const version = { id: 'mv_large', resident_id: id, seq: 2, parent_id: resident.head_version, reason: 'edit', items, note: null, hash: 'h', created_at: resident.created_at };
  await base.store.commit([{ op: 'insert', table: 'memory_versions', row: version }, { op: 'update', table: 'residents', where: { id }, patch: { head_version: version.id } }]);
  assert.equal((await change('remove', { id: 'mem_7' })).status, 200);
  assert.equal((await change('edit', { items: items.slice(0, 201), base: (await now()).id })).status, 200);
  assert.equal((await now()).items.length, 201);
});
