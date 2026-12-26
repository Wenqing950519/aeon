// Two commands at once. Reads are not part of the write batch, so whatever a command relied on must
// still hold when it writes. Each test lets a rival finish exactly in between.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAssignment } from '../src/core/tasks.mjs';
import { retireResident } from '../src/core/residents.mjs';
import { createWorld } from '../src/core/worlds.mjs';
import { ConflictError } from '../src/store/schema.mjs';
import { addResidents, claimAll, openAlerts, openBase, runningWorld } from './helpers.mjs';

// Runs `rival` just before the first batch that writes to `table`.
function letRivalFirst({ store }, table, rival) {
  const { commit } = store;
  store.commit = async (operations) => {
    if (operations.some((operation) => operation.op !== 'require' && operation.table === table)) {
      store.commit = commit;
      await rival();
    }
    return commit(operations);
  };
}

const refusal = (code) => (error) => error.code === code;

test('a batch is all or nothing, and a missed expectation is a conflict', async (context) => {
  const { store } = openBase(context);
  const insert = (key) => ({ op: 'insert', table: 'settings', row: { key, value: { n: 1 } } });
  await store.commit([insert('one')]);
  const refused = [
    [insert('two'), insert('one')],
    [insert('two'), { op: 'update', table: 'settings', where: { key: 'one', value: { n: 2 } }, patch: { value: null }, expect: 1 }],
    [insert('two'), { op: 'require', table: 'settings', where: { key: 'gone' }, count: 1 }],
  ];
  for (const operations of refused) await assert.rejects(store.commit(operations), ConflictError);
  assert.equal(await store.count('settings'), 1);
  await store.commit([{ op: 'update', table: 'settings', where: { key: 'one', value: { n: 1 } }, patch: { value: null }, expect: 1 }]);
  assert.deepEqual(await store.get('settings', { key: 'one', value: null }), { key: 'one', value: null });
});

test('a long list of ids is still one query', async (context) => {
  const base = openBase(context);
  const [id] = await addResidents(base.ctx, 1);
  const ids = [...Array.from({ length: 500 }, (_, index) => `res_${index}`), id];
  assert.deepEqual(await base.store.list('residents', { where: { id: { in: ids } }, columns: ['name'] }), [{ name: '居民1' }]);
});

test('nobody is given work while they retire, and nobody retires out of a new world', async (context) => {
  const base = openBase(context);
  const [first, second] = await addResidents(base.ctx, 2);
  letRivalFirst(base, 'tasks', () => retireResident(base.ctx, first));
  await assert.rejects(createAssignment(base.ctx, { title: '工作', brief: '做事。', resident_id: first }), refusal('resident_retired'));
  assert.equal(await base.store.count('tasks'), 0);

  letRivalFirst(base, 'residents', () => createWorld(base.ctx, { name: '新世界', template: 'harbor', residents: [second] }));
  await assert.rejects(retireResident(base.ctx, second), refusal('resident_busy'));
});

test('an answer does not land once another key holds the task', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/tasks', { title: '工作', brief: '做事。' });
  const [slow, quick] = [await base.key(), await base.key()];
  const { body: { task } } = await base.agent(slow, 'next');
  letRivalFirst(base, 'tasks', async () => {
    base.clock.minutes(21);
    assert.equal((await base.agent(quick, 'next')).body.task.id, task.id);
  });
  const late = await base.agent(slow, 'report', { task_id: task.id, report: { summary: '遲到的報告' } });
  assert.equal(late.body.error.code, 'claimed_by_other');
  assert.equal((await base.agent(quick, 'report', { task_id: task.id, report: { summary: '準時的報告' } })).status, 200);
});

test('a key taken back in the middle of a request takes no task', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/tasks', { title: '工作', brief: '做事。' });
  const { key: { id }, secret } = await base.must('POST', '/api/keys', { label: '鑰匙', scope: { type: 'all' } });
  letRivalFirst(base, 'tasks', () => base.must('POST', `/api/keys/${id}/revoke`, {}));
  assert.equal((await base.agent(secret, 'next')).body.error.code, 'key_revoked');
  assert.equal(await base.store.count('tasks', { status: 'open' }), 1);
});

test('a fourth lesson and a second copy of an alert do not slip in', async (context) => {
  const base = openBase(context);
  const { id, residents } = await runningWorld(base, 1, { template: 'freeform', config: { setting: '一間房間' } });
  const [{ key, taskId }] = await claimAll(base, residents, id);
  const propose = (text) => base.agent(key, 'lesson', { task_id: taskId, text });
  await propose('第一條');
  await propose('第二條');
  letRivalFirst(base, 'lessons', () => propose('第三條'));
  assert.equal((await propose('第四條')).body.error.code, 'too_many_lessons');

  const warn = () => base.agent(key, 'alert', { task_id: taskId, summary: '有點奇怪' });
  letRivalFirst(base, 'alerts', warn);
  await warn();
  assert.deepEqual((await openAlerts(base, 'ai_report')).map((alert) => alert.count), [2]);
});

test('AEON does not resume past a critical alert that arrives meanwhile', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/pause', {});
  const row = { id: 'alr_1', severity: 'critical', rule: 'cross_seat_access', summary: '測試', detail: {}, status: 'open', count: 1, created_at: '2026-12-26T08:00:00.000Z', last_at: '2026-12-26T08:00:00.000Z' };
  letRivalFirst(base, 'settings', () => base.store.commit([{ op: 'insert', table: 'alerts', row }]));
  assert.equal((await base.admin('POST', '/api/aeon/resume', {})).body.error.code, 'unacked_critical');
});
