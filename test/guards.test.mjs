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

const READS = ['get', 'list', 'count', 'countBy', 'readAll'];

// Tells the same story once for every read its command makes, with the rival finishing right after that read.
async function inEveryGap({ store }, story) {
  for (let gap = 1, reads = gap; reads >= gap; gap += 1) {
    const { command, rival, check } = await story();
    const own = Object.fromEntries(READS.map((name) => [name, store[name]]));
    reads = 0;
    for (const name of READS) {
      store[name] = async (...query) => {
        const answer = await own[name](...query);
        reads += 1;
        if (reads === gap) await rival();
        return answer;
      };
    }
    const answer = await command();
    Object.assign(store, own);
    await check(answer, `rival after read ${gap}`);
  }
}

// A shopping world with one task in the hands of one key. `quote` sends the first step.
async function shopping(base) {
  const { id } = await runningWorld(base, 1, { template: 'procurement', config: { max_steps: 4 } });
  const key = await base.key({ type: 'world', world_id: id });
  const { body: { task } } = await base.agent(key, 'next');
  return { id, task, quote: () => base.agent(key, 'act', { task_id: task.id, step: 1, action: { kind: 'quote', offer_id: 'cloud-a', quantity: 1 } }) };
}

const refusal = (code) => (error) => error.code === code;

// Two residents who wait in a world and in the district, and the two ways in which an AI comes for one of them.
async function twoWaiting(base) {
  const { id, residents } = await runningWorld(base, 2, { template: 'harbor' });
  await base.must('POST', '/api/life', { residents, enabled: true, grant: 5 });
  const [turns, visits] = await Promise.all(['resident', 'life'].map((type) => Promise.all(residents.map((resident_id) => base.key({ type, resident_id })))));
  return {
    id,
    ways: {
      tasks: { come: (which) => base.agent(turns[which], 'next'), isIn: ({ body }) => Boolean(body.task), count: () => base.store.count('tasks', { status: 'claimed' }) },
      lives: { come: (which) => base.agent(visits[which], 'life_next', { request_id: 'visit' }), isIn: ({ body }) => body.status === 'ok', count: () => base.store.count('lives', { lease_until: { gt: '' } }) },
    },
  };
}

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

test('a pause that comes in between holds back what was about to begin', async (context) => {
  const base = openBase(context);
  const { ways } = await twoWaiting(base);
  for (const [table, { come, count }] of Object.entries(ways)) {
    letRivalFirst(base, table, () => base.must('POST', '/api/aeon/pause', {}));
    const { status, body } = await come(0);
    assert.deepEqual([status, body.error?.code, await count()], [423, 'aeon_paused', 0], `${table}: nobody works while everything stands still`);
    await base.must('POST', '/api/aeon/resume', {});
  }
});

test('of two who come for the last free place at the same moment one gets it', async (context) => {
  const base = openBase(context);
  const { id, ways } = await twoWaiting(base);
  await base.must('POST', `/api/worlds/${id}/parallelism`, { parallelism: 1 });
  await base.must('POST', '/api/life/parallelism', { parallelism: 1 });
  for (const [table, { come, isIn, count }] of Object.entries(ways)) {
    let quick;
    letRivalFirst(base, table, async () => { quick = await come(1); });
    const slow = await come(0);
    assert.deepEqual([isIn(quick), isIn(slow), await count()], [true, false, 1], table);
  }
});

test('turning off automatic approval before a lesson commits leaves it for review', async (context) => {
  const base = openBase(context);
  const [resident_id] = await addResidents(base.ctx, 1, { auto_approve: true });
  const { task } = await base.must('POST', '/api/tasks', { title: '記錄天氣', brief: '寫下一句話。', resident_id });
  const key = await base.key();
  await base.agent(key, 'next');
  await base.agent(key, 'report', { task_id: task.id, report: { summary: '雨停了。' } });
  const path = '/api/residents/' + resident_id;
  const { list } = base.store;
  base.store.list = async (table, query) => {
    if (table === 'lessons') {
      base.store.list = list;
      await base.must('PATCH', path, { auto_approve: false });
    }
    return list(table, query);
  };
  const { body } = await base.agent(key, 'lesson', { task_id: task.id, text: '雨後路滑。', importance: 9 });
  assert.equal(body.status, 'pending');
  assert.equal((await base.store.get('lessons', { id: body.lesson_id })).importance, 9);
  assert.deepEqual((await base.must('GET', path)).memory.items, []);
});

test('a fourth lesson and a second copy of an alert do not slip in', async (context) => {
  const base = openBase(context);
  const { id, residents } = await runningWorld(base, 1, { template: 'freeform', config: { setting: '一間房間' } });
  const [{ key, taskId }] = await claimAll(base, residents, id);
  await base.agent(key, 'act', { task_id: taskId, action: { kind: 'pass' } });
  const propose = (text) => base.agent(key, 'lesson', { task_id: taskId, text });
  const early = await propose('還在等主持人。');
  assert.deepEqual([early.status, early.body.error?.code], [409, 'round_unsettled']);
  assert.equal(await base.store.count('lessons'), 0);
  await base.must('POST', `/api/worlds/${id}/host`, { public: '房間裡一片安靜。' });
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

test('a step sent twice at the same moment counts once', async (context) => {
  const base = openBase(context);
  await inEveryGap(base, async () => {
    const { id, task, quote } = await shopping(base);
    const answers = [];
    return {
      command: quote,
      rival: async () => { answers.push(await quote()); },
      async check(answer, when) {
        for (const { status, body } of [answer, ...answers]) assert.deepEqual([status, body.step, body.observation?.quote_id], [200, 1, 'q-1'], when);
        const { state } = await base.store.get('worlds', { id });
        const { result } = await base.store.get('tasks', { id: task.id });
        assert.deepEqual([state.seats.s01.steps, result.steps.length, await base.store.count('events', { world_id: id, kind: 'step' })], [1, 1, 1], when);
      },
    };
  });
});

test('a record exported while somebody answers still checks out', async (context) => {
  const base = openBase(context);
  await inEveryGap(base, async () => {
    const { id, quote } = await shopping(base);
    return {
      command: () => base.must('GET', `/api/worlds/${id}/export`),
      rival: quote,
      check: async (record, when) => assert.equal((await base.must('POST', '/api/verify', record)).summary, '紀錄完整，沒有被改動。', when),
    };
  });
});
