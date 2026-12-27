import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeActivity } from '../public/js/activity.mjs';
import { addResidents, claimAll, openAlerts, openBase, runningWorld, world } from './helpers.mjs';

const ROOM = { template: 'freeform', config: { setting: '停電的車站' } };

const answerAll = async (base, id, action) => {
  for (const task of await base.store.list('tasks', { where: { world_id: id, kind: 'turn', status: 'open' } })) {
    const key = await base.key({ type: 'resident', resident_id: task.resident_id, world_id: id });
    const { status, body } = await base.agent(key, 'next').then(() => base.agent(key, 'act', { task_id: task.id, action }));
    assert.equal(status, 200, JSON.stringify(body));
  }
};

test('a manual world waits for the admin to settle and to open the next round', async (context) => {
  const base = openBase(context);
  const { id, residents } = await runningWorld(base, 2, { template: 'harbor', mode: 'manual' });
  const early = await base.admin('POST', `/api/worlds/${id}/settle`, {});
  assert.equal(early.body.error.code, 'round_incomplete');
  assert.match(early.body.error.message, /居民1、居民2/);
  const [{ key, taskId }] = await claimAll(base, residents.slice(0, 1), id);
  await base.agent(key, 'act', { task_id: taskId, action: { kind: 'buy', quantity: 1 } });
  const almost = await base.admin('POST', `/api/worlds/${id}/settle`, {});
  assert.equal(almost.body.error?.code, 'round_incomplete', 'one who is missing is enough to ask first');
  assert.match(almost.body.error.message, /還有人沒交：居民2。/);
  await answerAll(base, id, { kind: 'buy', quantity: 1 });
  assert.equal((await world(base, id)).round_status, 'ready');
  assert.equal((await base.admin('POST', `/api/worlds/${id}/open-round`, {})).body.error.code, 'round_open');
  const settled = await base.must('POST', `/api/worlds/${id}/settle`, {});
  assert.deepEqual([settled.world.round, settled.world.round_status], [1, 'idle']);
  assert.equal((await base.must('POST', `/api/worlds/${id}/open-round`, {})).world.round, 2);
});

test('forcing a settlement treats the missing residents as passing and says so in the log', async (context) => {
  const base = openBase(context);
  const { id, residents } = await runningWorld(base, 3, { template: 'harbor', mode: 'manual' });
  const [one, two] = await claimAll(base, residents.slice(0, 2), id);
  await base.agent(one.key, 'act', { task_id: one.taskId, action: { kind: 'buy', quantity: 1 } });
  await base.must('POST', `/api/worlds/${id}/settle`, { force: true });
  const [settled] = await base.store.list('events', { where: { world_id: id, kind: 'round_settled' } });
  assert.deepEqual([settled.data.forced, settled.actor.kind], [['s02', 's03'], 'admin']);
  assert.equal((await base.agent(two.key, 'act', { task_id: two.taskId, action: { kind: 'pass' } })).body.error.code, 'task_closed');
});

test('a hosted round nobody waited for to the end says so again where it is settled, after the host has decided', async (context) => {
  const base = openBase(context);
  const { id, residents } = await runningWorld(base, 3, ROOM);
  const [first] = await claimAll(base, residents.slice(0, 1), id);
  await base.agent(first.key, 'act', { task_id: first.taskId, action: { kind: 'pass' } });
  await base.must('POST', `/api/worlds/${id}/settle`, { force: true });
  await base.must('POST', `/api/worlds/${id}/host`, { public: '安靜的一夜。' });
  await answerAll(base, id, { kind: 'pass' });
  await base.must('POST', `/api/worlds/${id}/host`, { public: '天亮了。' });
  const settled = await base.store.list('events', { where: { world_id: id, kind: 'round_settled' }, order: 'seq' });
  assert.deepEqual(settled.map(({ data }) => data.forced), [['s02', 's03'], []]);
  const { entries } = await base.must('GET', `/api/activity?world=${id}`);
  const told = entries.filter(({ kind }) => ['host_needed', 'round_settled'].includes(kind)).map((event) => describeActivity(event).text);
  assert.deepEqual(told.sort(), [
    '第 1 回合不再等了，略過 2 位居民，等主持人決定結果', '第 1 回合結算完成，略過 2 位居民', '第 2 回合交齊了，等主持人決定結果', '第 2 回合結算完成',
  ].sort());
});

test('the round limit stops a world until the admin raises it', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 1, { template: 'harbor', max_rounds: 2 });
  await answerAll(base, id, { kind: 'buy', quantity: 1 });
  await answerAll(base, id, { kind: 'buy', quantity: 1 });
  assert.equal((await world(base, id)).status, 'limit_reached');
  assert.equal(await base.store.count('tasks', { status: 'open' }), 0);
  assert.equal((await openAlerts(base, 'limit_reached'))[0].severity, 'info');
  assert.equal((await base.admin('POST', `/api/worlds/${id}/open-round`, {})).body.error.code, 'world_not_running');
  assert.equal((await base.admin('POST', `/api/worlds/${id}/resume`, {})).body.error.code, 'limit_not_raised');
  const resumed = await base.must('POST', `/api/worlds/${id}/resume`, { max_rounds: 3 });
  assert.deepEqual([resumed.world.status, resumed.world.round], ['running', 3]);
});

test('a world that goes on no longer says why it stood still', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 1, { template: 'harbor' });
  const said = async () => {
    const { world: page } = await base.must('GET', `/api/worlds/${id}`);
    const { worlds: [row] } = await base.must('GET', '/api/worlds');
    return [page, row].map(({ status, pause_reason: reason }) => [status, reason]);
  };
  await base.must('POST', `/api/worlds/${id}/pause`, { reason: '等新的設定' });
  assert.deepEqual(await said(), [['paused', '等新的設定'], ['paused', '等新的設定']]);
  await base.must('POST', `/api/worlds/${id}/resume`, {});
  assert.deepEqual(await said(), [['running', null], ['running', null]], 'on its own page and in the list');
});

test('an automatic world skips ahead to a reminder, but waits for the admin when all is quiet', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 1, { template: 'harbor' });
  await answerAll(base, id, { kind: 'schedule', after: 9 });
  const jumped = await world(base, id);
  assert.deepEqual([jumped.round, jumped.state.tick], [2, 10]);
  await answerAll(base, id, { kind: 'pass' });
  assert.deepEqual([(await world(base, id)).round, (await world(base, id)).round_status], [2, 'idle']);
  const { attention } = await base.must('GET', '/api/home');
  assert.ok(attention.items.some((item) => item.kind === 'world_idle' && item.target_id === id));
  assert.equal((await base.must('POST', `/api/worlds/${id}/open-round`, {})).people[0].round_status, 'waiting');
});

test('a hosted round: private outcomes and messages reach only the right resident', async (context) => {
  const base = openBase(context);
  const residents = await addResidents(base.ctx, 3);
  const created = await base.must('POST', '/api/worlds', { name: '車站', residents, ...ROOM, config: { setting: '停電的車站', roles: { [residents[1]]: '臥底' } } });
  const { id } = created.world;
  await base.must('POST', `/api/worlds/${id}/start`, {});
  const seats = await claimAll(base, residents, id);
  assert.equal(seats[1].packet.view.your_role, '臥底');
  assert.ok(!JSON.stringify(seats[0].packet).includes('臥底'));
  const say = (index, action) => base.agent(seats[index].key, 'act', { task_id: seats[index].taskId, action: { kind: 'intent', ...action } });
  await say(0, { do: '找手電筒', say: '悄悄話', to: 's02' });
  await say(1, { do: '守著門', say: '大家好' });
  await say(2, { do: '睡覺' });
  assert.equal((await world(base, id)).round_status, 'hosting');
  assert.equal((await base.admin('POST', `/api/worlds/${id}/settle`, { force: true })).body.error.code, 'host_pending');

  const host = await base.key({ type: 'host' });
  const { body: packet } = await base.agent(host, 'next');
  assert.deepEqual(packet.view.intents.map((row) => row.intent.do), ['找手電筒', '守著門', '睡覺']);
  const refused = await base.agent(host, 'report', { task_id: packet.task.id, report: { public: 'x', private: { s09: 'y' } } });
  assert.equal(refused.body.error.code, 'invalid_ruling');
  const ruling = { public: '燈亮了。', private: { s01: '你找到手電筒。' }, notes: '燈亮著。', flags: ['有人一直睡覺'] };
  assert.equal((await base.agent(host, 'report', { task_id: packet.task.id, report: ruling })).status, 200);
  assert.equal((await openAlerts(base, 'host_flag')).length, 1);

  const views = [];
  for (const { key } of seats) views.push((await base.agent(key, 'next')).body.view);
  assert.deepEqual(views.map((view) => view.your_outcomes.length), [1, 0, 0]);
  assert.deepEqual(views.map((view) => view.messages.map((message) => message.text)), [['悄悄話', '大家好'], ['悄悄話', '大家好'], ['大家好']]);
  assert.deepEqual([views[2].world_notes, views[2].recent_narration[0].text], ['燈亮著。', '燈亮了。']);
  const { board } = await base.must('GET', `/api/worlds/${id}`);
  assert.equal(board.feed[0].messages[0].from_name, '居民1');
});

test('the admin can host, naming residents by id', async (context) => {
  const base = openBase(context);
  const { id, residents } = await runningWorld(base, 2, ROOM);
  assert.equal((await base.admin('POST', `/api/worlds/${id}/host`, { public: 'x' })).body.error.code, 'no_ruling_due');
  await answerAll(base, id, { kind: 'pass' });
  const wrong = await base.admin('POST', `/api/worlds/${id}/host`, { public: '' });
  assert.match(wrong.body.error.message, /公開結果/);
  await base.must('POST', `/api/worlds/${id}/host`, { public: '安靜的一夜。', private: { [residents[1]]: '你聽到腳步聲。' } });
  const after = await world(base, id);
  assert.deepEqual([after.round, after.state.outcomes.s02[0].text], [2, '你聽到腳步聲。']);
});

test('a resident decision excludes the same key from hosting only that round and world', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 1, ROOM);
  const rule = async (key) => {
    const { body: { task } } = await base.agent(key, 'next');
    assert.equal(task.kind, 'host');
    assert.equal((await base.agent(key, 'report', { task_id: task.id, report: { public: '安靜。' } })).status, 200);
  };
  const everything = await base.key();
  const { body: { task } } = await base.agent(everything, 'next');
  const submitted = await base.agent(everything, 'act', { task_id: task.id, action: { kind: 'pass' }, next: true });
  assert.equal(submitted.body.accepted, true);
  assert.deepEqual(submitted.body.next, { task: null });
  assert.equal((await base.agent(everything, 'status')).body.waiting.host, 0);
  const blocked = await base.agent(everything, 'next');
  assert.equal(blocked.body.task, null);
  assert.equal(blocked.body.view, undefined);
  const host = await base.store.get('tasks', { world_id: id, kind: 'host' });
  const denied = await base.agent(everything, 'report', { task_id: host.id, report: { public: '自己決定。' } });
  assert.deepEqual([denied.status, denied.body.error.code], [403, 'host_conflict']);
  assert.equal((await world(base, id)).round_status, 'hosting');
  assert.equal(await base.store.count('events', { world_id: id, kind: 'ruling' }), 0);
  const other = await runningWorld(base, 1, { ...ROOM, name: '另一個車站', max_rounds: 1 });
  await answerAll(base, other.id, { kind: 'pass' });
  assert.equal((await base.agent(everything, 'status')).body.waiting.host, 1);
  await rule(everything);
  assert.equal((await world(base, other.id)).status, 'limit_reached');
  await rule(await base.key({ type: 'host', world_id: id }));
  await answerAll(base, id, { kind: 'pass' });
  await rule(everything);
  await answerAll(base, id, { kind: 'pass' });
  await base.must('POST', `/api/worlds/${id}/host`, { public: '管理員主持。' });
  const { rulings } = await base.must('GET', `/api/worlds/${id}`);
  assert.deepEqual(rulings.map((row) => [row.round, row.via, row.same_key_as_residents]), [[1, 'ai', false], [2, 'ai', false], [3, 'admin', false]]);
  assert.equal(await base.store.count('alerts', { world_id: id, status: 'open' }), 0);
});

test('a conflicting host lease from an older version cannot be renewed or used', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 1, { ...ROOM, research: { condition: 'full' } });
  const key = await base.key({ type: 'world', world_id: id });
  const { body: { task } } = await base.agent(key, 'next');
  await base.agent(key, 'act', { task_id: task.id, action: { kind: 'pass' } });
  const { done_by } = await base.store.get('tasks', { id: task.id });
  const host = await base.store.get('tasks', { world_id: id, kind: 'host' });
  const hold = () => base.store.commit([{ op: 'update', table: 'tasks', where: { id: host.id }, patch: {
    status: 'claimed', claimed_by: done_by, lease_until: task.lease_until,
  } }]);
  await hold();
  assert.equal((await base.agent(key, 'status')).body.current_task, null);
  assert.equal((await base.agent(key, 'next')).body.task, null);
  assert.equal((await base.store.get('tasks', { id: host.id })).status, 'open');
  await hold();
  const denied = await base.agent(key, 'report', { task_id: host.id, report: { public: '自行裁決。' } });
  assert.equal(denied.status, 403);
  assert.equal((await base.agent(await base.key({ type: 'host' }), 'next')).body.task, null);
  const separate = await base.key({ type: 'host', world_id: id });
  assert.equal((await base.agent(separate, 'next')).body.task.id, host.id);
  assert.equal((await base.agent(separate, 'report', { task_id: host.id, report: { public: '安靜。' } })).status, 200);
});

test('worlds are checked before they are created', async (context) => {
  const base = openBase(context);
  const [one, two] = await addResidents(base.ctx, 2);
  const create = (input) => base.admin('POST', '/api/worlds', { name: '世界', template: 'harbor', residents: [one, two], ...input });
  const message = async (input) => (await create(input)).body.error.message;
  assert.match(await message({ residents: [] }), /需要 1 到 144 位居民/);
  assert.match(await message({ residents: Array.from({ length: 145 }, (_, i) => 'resident-' + i) }), /144/);
  assert.match(await message({ residents: [one, one] }), /不能重複/);
  assert.match(await message({ config: { supply: 65 } }), /每回合供貨量.*0 到 64/);
  assert.match(await message({ template: 'freeform' }), /情境設定.*必須填寫/);
  assert.match(await message({ template: 'nope' }), /找不到這個範本/);
  assert.match(await message({ surprise: 1 }), /不是這裡可用的欄位/);
  await base.must('POST', `/api/residents/${two}/retire`, {});
  assert.match(await message({}), /已退休/);
});

test('a frozen world keeps the memory it started with; other worlds use the newest', async (context) => {
  const base = openBase(context);
  const residents = await addResidents(base.ctx, 1);
  const start = async (freeze) => {
    const { world: { id } } = await base.must('POST', '/api/worlds', { name: '世界', template: 'harbor', residents, freeze_memory: freeze });
    await base.must('POST', `/api/worlds/${id}/start`, {});
    return id;
  };
  const frozen = await start(true);
  const live = await start(false);
  await base.must('POST', `/api/residents/${residents[0]}/memory/add`, { text: '新的記憶' });
  const remembered = async (id) => (await base.agent(await base.key({ type: 'world', world_id: id }), 'next')).body.you.memory.items.length;
  assert.deepEqual([await remembered(frozen), await remembered(live)], [0, 1]);
});

test('finishing a world closes its tasks', async (context) => {
  const base = openBase(context);
  const { id, residents } = await runningWorld(base, 2, { template: 'procurement' });
  assert.equal((await base.admin('POST', `/api/residents/${residents[0]}/retire`, {})).body.error.code, 'resident_busy');
  await base.must('POST', `/api/worlds/${id}/finish`, {});
  assert.equal(await base.store.count('tasks', { world_id: id, status: 'cancelled' }), 2);
  assert.equal((await base.admin('POST', `/api/worlds/${id}/finish`, {})).body.error.code, 'world_finished');
});

test('forcing a step by step world ends every open task', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 2, { template: 'procurement' });
  const settled = await base.must('POST', `/api/worlds/${id}/settle`, { force: true });
  assert.deepEqual([settled.world.status, settled.people.map((person) => person.round_status)], ['finished', ['submitted', 'submitted']]);
});
