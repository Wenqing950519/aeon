import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimAll, openBase, runningWorld } from './helpers.mjs';
import { firstMorning, successful } from './life-helpers.mjs';

const pending = async (base, key) => (await successful(base.agent(key, 'next', { reflection: true }))).reflection;
const submit = (base, seat, action = { kind: 'pass' }) =>
  successful(base.agent(seat.key, 'act', { task_id: seat.taskId, reflect: true, action }));

test('a waiting decision is not an experience, even when all turns are done or a world was stopped', async (t) => {
  const base = openBase(t);
  const { id, residents } = await runningWorld(base, 2, { template: 'harbor', mode: 'manual', config: { supply: 1 } });
  const [a, b] = await claimAll(base, residents, id);
  const action = { kind: 'buy', quantity: 2 };
  const learn = (text) => base.agent(a.key, 'lesson', { task_id: a.taskId, text, reflection: true });
  assert.equal((await submit(base, a, action)).reflection_pending, true);
  assert.equal(await pending(base, a.key), null);
  assert.equal((await learn('貨物已到。')).body.error.code, 'round_unsettled');
  await submit(base, b);
  assert.equal(await pending(base, a.key), null);
  assert.equal((await learn('貨物已到。')).status, 409);
  assert.equal(await base.store.count('lessons'), 0);
  await base.must('POST', '/api/worlds/' + id + '/settle', {});
  assert.equal((await base.agent(a.key, 'status')).body.pending_reflections, 1);
  assert.equal((await base.agent(a.key, 'lesson', { reflection: true, skip: true })).status, 422);
  await base.must('POST', '/api/residents/' + a.residentId + '/memory/add', { text: '結算後加的內容' });
  const seen = await pending(base, a.key);
  assert.equal(seen.packet.task.id, a.taskId);
  assert.deepEqual(seen.packet.you.memory, a.packet.you.memory);
  assert.deepEqual(seen.action, action);
  assert.equal(seen.settlement.result.kind, 'buy');
  assert.equal(seen.settlement.round, 1);
  assert.deepEqual(await pending(base, a.key), seen);
  assert.equal(await pending(base, await base.key()), null);
  const outcomes = await Promise.all(['甲', '乙'].map(learn));
  assert.deepEqual(outcomes.map(({ status }) => status).sort(), [200, 409]);
  const kept = outcomes.findIndex(({ status }) => status === 200);
  assert.equal((await successful(learn(['甲', '乙'][kept]))).replayed, true);
  assert.equal(await base.store.count('lessons'), 1);
  assert.equal(await pending(base, a.key), null);
  assert.equal((await submit(base, a, action)).replayed, true);
  assert.equal(await pending(base, a.key), null);
  await base.must('POST', '/api/worlds/' + id + '/open-round', {});
  const { task } = await successful(base.agent(a.key, 'next'));
  await submit(base, { ...a, taskId: task.id });
  await base.must('POST', '/api/worlds/' + id + '/finish', {});
  assert.equal(await pending(base, a.key), null);
  assert.equal((await successful(base.agent(a.key, 'status'))).pending_reflections ?? 0, 0);
  assert.equal((await base.agent(a.key, 'lesson', { task_id: task.id, text: '沒結算的經驗' })).status, 409);
  assert.ok(await pending(base, b.key));
  await base.must('POST', '/api/residents/' + b.residentId + '/retire', {});
  assert.equal(await pending(base, b.key), null);
  assert.equal(await base.store.count('tasks', { review: 'reflect' }), 0);
});

test('a hosted reflection exposes only that round’s public and personal outcome and can be declined', async (t) => {
  const base = openBase(t);
  const { id, residents } = await runningWorld(base, 2, { template: 'freeform', config: { setting: '同桌' } });
  const [a, b] = await claimAll(base, residents, id);
  await submit(base, a);
  await submit(base, b, { kind: 'intent', do: '他人私下行動' });
  assert.equal(await pending(base, a.key), null);
  await base.must('POST', '/api/worlds/' + id + '/host', {
    public: '門開了', private: { [a.residentId]: '一把傘', [b.residentId]: '他人的結果' },
  });
  const mine = await pending(base, a.key);
  assert.equal(mine.settlement.public, '門開了');
  assert.equal(mine.settlement.private, '一把傘');
  assert.doesNotMatch(JSON.stringify(mine), /他人私下行動|他人的結果/);
  const skip = () => base.agent(a.key, 'lesson', { task_id: a.taskId, reflection: true, skip: true });
  assert.equal((await successful(skip())).skipped, true);
  assert.equal((await successful(skip())).replayed, true);
  assert.equal(await pending(base, a.key), null);
  assert.equal((await pending(base, b.key)).packet.task.id, b.taskId);
  assert.equal(await base.store.count('lessons'), 0);
  assert.equal(await base.store.count('tasks', { status: 'claimed' }), 0);
});

test('the runner can audit exactly the memory items sent in both kinds of packet', async (t) => {
  const { id, base, key } = await firstMorning(t);
  const { memory } = await base.must('POST', '/api/residents/' + id + '/memory/add', { text: '選過的一條記憶' });
  const daily = await key('read');
  const visitor = await successful(daily.next());
  const { task } = await base.must('POST', '/api/tasks', { title: '查資料', brief: '確認', resident_id: id });
  const work = await successful(base.agent(await base.key(), 'next'));
  assert.equal(work.task.id, task.id);
  for (const { you } of [visitor, work]) {
    assert.equal(you.memory.items[0].id, memory.items[0].id);
    assert.equal(you.memory.items[0].source, undefined);
  }
});
