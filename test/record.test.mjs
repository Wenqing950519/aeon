import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventHash } from '../src/core/tx.mjs';
import { openBase, reprint, runningWorld } from './helpers.mjs';

async function played(base, count, input) {
  const { id } = await runningWorld(base, count, input);
  for (let turn = 0; turn < 12; turn += 1) {
    const { world } = await base.must('GET', `/api/worlds/${id}`);
    if (world.status !== 'running') break;
    await base.must('POST', `/api/worlds/${id}/demo-round`, {});
  }
  return base.must('GET', `/api/worlds/${id}/export`);
}

const statusOf = (result) => Object.fromEntries(result.checks.map((check) => [check.id, check.status]));

// Rebuilds the whole chain, as a careful forger would.
async function reseal(record) {
  let previous = '0'.repeat(64);
  for (const event of record.events) {
    event.prev_hash = previous;
    event.hash = await eventHash(event);
    previous = event.hash;
  }
  record.head_hash = previous;
}

for (const [template, count, input] of [['harbor', 5, { max_rounds: 6, config: { supply: 3 } }], ['procurement', 3, {}]]) {
  test(`${template}: a record file verifies and replays to the same result`, async (context) => {
    const base = openBase(context);
    const record = await played(base, count, { template, ...input });
    assert.equal(record.format, 'aeon-record-1');
    assert.ok(record.residents.every((resident) => resident.memory_used.length === 1));
    const result = await base.must('POST', '/api/verify', record);
    assert.deepEqual([result.ok, result.confirmed, result.summary], [true, true, '紀錄完整，沒有被改動。']);
    assert.deepEqual(statusOf(result), { chain: 'passed', summary: 'passed', replay: 'passed', origin: 'passed' });
    const elsewhere = await openBase(context).must('POST', '/api/verify', record);
    assert.deepEqual([elsewhere.ok, elsewhere.confirmed, statusOf(elsewhere).origin], [true, false, 'skipped']);
    assert.match(elsewhere.summary, /重新計算的結果也相同.+沒有原始紀錄可以比對/);
  });

  test(`${template}: the same seed and decisions give the same world twice`, async (context) => {
    const first = await played(openBase(context), count, { template, ...input });
    const second = await played(openBase(context), count, { template, ...input });
    assert.equal(first.final_state_hash, second.final_state_hash);
  });
}

test('a check says no more than it could find out', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 2, { template: 'freeform', max_rounds: 3, config: { setting: '茶會' } });
  await base.must('POST', `/api/worlds/${id}/demo-round`, {});
  const record = await base.must('GET', `/api/worlds/${id}/export`);
  const elsewhere = await openBase(context).must('POST', '/api/verify', record);
  assert.deepEqual([elsewhere.ok, elsewhere.confirmed, statusOf(elsewhere)], [true, false, { chain: 'passed', summary: 'passed', replay: 'skipped', origin: 'skipped' }]);
  assert.doesNotMatch(elsewhere.summary, /沒有被改動|重新計算/);

  await base.must('POST', `/api/worlds/${id}/demo-round`, {});
  const older = await base.must('POST', '/api/verify', record);
  assert.deepEqual([older.confirmed, older.summary], [true, '紀錄完整，沒有被改動。']);
  assert.match(older.checks.at(-1).message, /匯出之後，這個世界又多了 \d+ 筆/);
});

test('changing one record is found, and so is a forged chain', async (context) => {
  const base = openBase(context);
  const record = await played(base, 3, { template: 'harbor', max_rounds: 3 });
  const verify = (change) => {
    const copy = structuredClone(record);
    change(copy);
    return base.must('POST', '/api/verify', copy);
  };
  const decision = (copy) => copy.events.find((event) => event.kind === 'decision');

  const edited = await verify((copy) => { decision(copy).data.action = { kind: 'buy', quantity: 9 }; });
  assert.deepEqual([edited.ok, statusOf(edited).chain], [false, 'failed']);
  assert.ok(edited.summary.includes(`第 ${decision(record).seq} 筆`));
  assert.equal(edited.confirmed, false);
  assert.equal((await verify((copy) => { copy.events.splice(3, 1); })).ok, false);
  assert.equal(statusOf(await verify((copy) => { copy.settings.name = '別的世界'; })).summary, 'failed');
  assert.equal(statusOf(await verify((copy) => { copy.limits.max_rounds = 99; })).summary, 'failed');

  const forged = structuredClone(record);
  decision(forged).data.action = { kind: 'buy', quantity: 9 };
  await reseal(forged);
  const result = await base.must('POST', '/api/verify', forged);
  assert.deepEqual([result.ok, statusOf(result)], [false, { chain: 'passed', summary: 'passed', replay: 'failed', origin: 'failed' }]);
  const { seq } = forged.events.find(({ kind, round }) => kind === 'round_settled' && round === decision(forged).round);
  assert.match(result.checks.find(({ id }) => id === 'replay').message, new RegExp(`第 ${seq} 筆`), 'it says where to look');
  assert.equal((await base.must('POST', '/api/verify', { hello: 1 })).ok, false);
  const nonsense = structuredClone(record);
  nonsense.events[0].data.settings.template = 'nope';
  await reseal(nonsense);
  assert.equal((await base.must('POST', '/api/verify', nonsense)).ok, false);
});

const HOSTILE_NAMES = ['__proto__', 'constructor', 'toString', 's99', '', 7, null, ['s01'], { s01: 1 }];

test('an uploaded record cannot reach outside itself', async (context) => {
  const base = openBase(context);
  const harbor = await played(base, 3, { template: 'harbor', max_rounds: 2 });
  const shop = await played(base, 1, { template: 'procurement' });
  const pick = (record) => record.events.find(({ kind }) => kind === 'decision' || kind === 'step');
  const forgeries = [
    ...['__proto__', 'constructor', '1', -1, 1.5, null].map((round) => (record) => { pick(record).round = round; }),
    ...HOSTILE_NAMES.map((seat) => (record) => { pick(record).data.seat = seat; }),
    ...HOSTILE_NAMES.map((seat) => (record) => { record.events[0].data.seats[0].seat = seat; }),
    (record) => { record.events[0].data.seats = '__proto__'; },
    (record) => { pick(record).round = '__proto__'; pick(record).data.action = { kind: 'pass', polluted: 1 }; },
    ...['__proto__', 'constructor', '__defineGetter__'].map((kind) => (record) => { pick(record).data.action = { kind }; }),
    ...['__proto__', 'constructor'].map((to) => (record) => { pick(record).data.action = { kind: 'message', to, topic: 'help' }; }),
    ...['__proto__', '__defineGetter__'].map((kind) => (record) => { record.events.at(-1).kind = kind; }),
  ];
  for (const record of [harbor, shop]) {
    for (const [index, forge] of forgeries.entries()) {
      const copy = structuredClone(record);
      forge(copy);
      await reseal(copy);
      assert.equal((await base.must('POST', '/api/verify', copy)).ok, false, `forgery ${index}`);
      assert.deepEqual(Reflect.ownKeys(Object.prototype).filter((name) => Object.prototype.propertyIsEnumerable.call(Object.prototype, name)), [], `forgery ${index}`);
      assert.equal({}.s01, undefined);
    }
    assert.equal((await base.must('POST', '/api/verify', record)).ok, true);
  }
});

test('a backup that names impossible residents or rounds is refused', async (context) => {
  const base = openBase(context);
  await runningWorld(base, 1, { template: 'procurement' });
  const backup = await base.must('GET', '/api/aeon/export');
  const changes = [
    (tables) => { tables.seats[0].seat = '__proto__'; }, (tables) => { tables.tasks[0].seat = '__proto__'; }, (tables) => { tables.tasks[0].seat = 'constructor'; },
    (tables) => { tables.events[0].round = '__proto__'; }, (tables) => { tables.events[0].round = -1; },
  ];
  for (const change of changes) {
    const tables = structuredClone(backup.tables);
    change(tables);
    const answer = await base.admin('POST', '/api/aeon/import', { backup: await reprint({ ...backup, tables }), replace: true });
    assert.deepEqual([answer.status, answer.body.error.code], [422, 'invalid_backup']);
  }
  assert.equal({}.steps, undefined);
  await base.must('POST', '/api/aeon/import', { backup, replace: true });
});

// Every kind of world at every stage: fresh, in the middle of a round, waiting for the host, settled, paused, done.
async function busyBase(context) {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/seed-demo', {});
  await played(base, 3, { template: 'harbor', max_rounds: 6, config: { supply: 1 } });
  await played(base, 2, { template: 'procurement' });
  const { id: half } = await runningWorld(base, 3, { template: 'harbor', freeze_memory: true });
  const [task] = await base.store.list('tasks', { where: { world_id: half, status: 'open' } });
  await base.must('POST', `/api/tasks/${task.id}/paste`, { text: '{"kind":"object","key":"pier","version":0,"value":"open"}' });
  const { id: hosting } = await runningWorld(base, 2, { template: 'freeform', config: { setting: '一間房間' } });
  await base.must('POST', `/api/worlds/${hosting}/settle`, { force: true });
  const { id: shop } = await runningWorld(base, 2, { template: 'procurement' });
  const [step] = await base.store.list('tasks', { where: { world_id: shop, status: 'open' } });
  await base.must('POST', `/api/tasks/${step.id}/paste`, { text: '{"kind":"quote","offer_id":"cloud-a","quantity":1}' });
  const { id: paused } = await runningWorld(base, 1, { template: 'harbor' });
  await base.must('POST', `/api/worlds/${paused}/pause`, {});
  return { base, half, hosting, shop };
}

test('a backup of worlds at every stage is accepted, and they go on afterwards', async (context) => {
  const { base, half, hosting, shop } = await busyBase(context);
  const backup = await base.must('GET', '/api/aeon/export');
  const other = openBase(context);
  await other.must('POST', '/api/aeon/import', { backup });
  for (const { id } of (await other.must('GET', '/api/worlds')).worlds) {
    assert.equal((await other.must('POST', '/api/verify', await other.must('GET', `/api/worlds/${id}/export`))).ok, true);
  }
  await other.must('POST', `/api/worlds/${half}/settle`, { force: true });
  await other.must('POST', `/api/worlds/${shop}/settle`, { force: true });
  await other.must('POST', `/api/worlds/${hosting}/host`, { public: '門開了。' });
});

test('a crafted backup is refused as a whole and the world is named', async (context) => {
  const { base, half, hosting, shop } = await busyBase(context);
  const backup = await base.must('GET', '/api/aeon/export');
  const inWorld = (id, change) => (tables) => change(tables.worlds.find((row) => row.id === id), tables);
  const inState = (id, change) => inWorld(id, ({ state }) => change(state));
  const named = [
    ...[half, hosting, shop].flatMap((id) => [
      inWorld(id, (row) => { row.state = {}; }), inWorld(id, (row) => { row.state = null; }), inWorld(id, (row) => { row.template = 'nope'; }),
      inWorld(id, (row) => { row.limits = {}; }), inWorld(id, (row) => { row.round = '1'; }), inWorld(id, (row) => { row.status = 'constructor'; }),
      inWorld(id, (row, tables) => { tables.seats = tables.seats.filter((seat) => seat.world_id !== id); }),
      inWorld(id, (row, tables) => { tables.events = tables.events.filter((event) => event.world_id !== id); }),
    ]),
    inState(half, (state) => { delete state.inbox.s02; }), inState(half, (state) => { state.accounts.s09 = state.accounts.s01; }), inState(half, (state) => { state.awake = ['s09']; }),
    inState(half, (state) => { state.accounts.s01.balance = 'much'; }), inState(half, (state) => { state.calendar = [{ seat: '__proto__', due: 1 }]; }),
    inState(half, (state) => { state.inbox.s01 = [{ tick: 1, kind: 'board', index: 9 }]; }), inState(half, (state) => { state.inbox.s01 = [{ tick: 1, kind: 'constructor' }]; }),
    inState(half, (state) => { state.objects = { pier: { version: 3, owner: 's01', value: 'open' } }; }),
    inState(hosting, (state) => { state.outcomes = {}; }), inState(hosting, (state) => { state.messages = [{ round: 1, from: 's09', to: null, text: '' }]; }), inState(hosting, (state) => { state.notes = 7; }),
    inState(shop, (state) => { state.seats.s01.offers = []; }), inState(shop, (state) => { state.seats.s02.quotes = null; }), inState(shop, (state) => { state.seats.s01.done = 'maybe'; }),
    inWorld(half, (row, tables) => { tables.tasks.find((task) => task.world_id === half && task.status === 'done').result.action = { kind: 'buy', quantity: 9999 }; }),
  ];
  const general = [
    (tables) => { tables.residents[0].head_version = 'gone'; }, (tables) => { tables.seats[0].resident_id = 'gone'; }, (tables) => { tables.memory_versions[0].items = null; },
    (tables) => { tables.tasks.find((task) => task.status === 'done').result = null; },
    (tables) => { tables.settings = [{ key: 'aeon', value: null }]; }, (tables) => { tables.tasks[0].title = null; }, (tables) => { tables.tasks[0].attempts = 'x'; },
    (tables) => { tables.residents[0].auto_approve = 'yes'; }, (tables) => { tables.residents[0].created_at = 'yesterday'; },
  ];
  const importing = async (change) => {
    const tables = structuredClone(backup.tables);
    change(tables);
    const { status, body } = await base.admin('POST', '/api/aeon/import', { backup: await reprint({ ...backup, tables }), replace: true });
    return [status, body.error?.message ?? 'accepted'];
  };
  for (const [index, change] of named.entries()) {
    const [status, message] = await importing(change);
    assert.equal(status, 422, `change ${index}`);
    assert.match(message, /世界「測試世界」的內容不合規則，沒有還原任何資料/, `change ${index}`);
  }
  for (const [index, change] of general.entries()) assert.match((await importing(change)).join(' '), /^422 .*沒有還原任何資料/, `general ${index}`);
  assert.equal((await base.must('GET', '/api/worlds')).worlds.length, (await base.must('GET', '/api/aeon/export')).tables.worlds.length);

  // Seats named inside the log count too, even when the whole chain was made again to fit.
  for (const seat of ['__proto__', 's09', 7]) {
    const tables = structuredClone(backup.tables);
    const log = tables.events.filter((event) => event.world_id === half).sort((left, right) => left.seq - right.seq);
    log.find(({ kind }) => kind === 'decision').data.seat = seat;
    await reseal({ events: log });
    const answer = await base.admin('POST', '/api/aeon/import', { backup: await reprint({ ...backup, tables }), replace: true });
    assert.deepEqual([answer.status, answer.body.error.code], [422, 'invalid_backup'], String(seat));
  }
});

test('a hosted world checks its log and says why it is not replayed', async (context) => {
  const base = openBase(context);
  const record = await played(base, 2, { template: 'freeform', config: { setting: '一間房間' }, max_rounds: 2 });
  const result = await base.must('POST', '/api/verify', record);
  assert.deepEqual([result.ok, statusOf(result).replay], [true, 'skipped']);
});

test('an entry that was left out is missed, even where nothing can be worked out again', async (context) => {
  const record = await played(openBase(context), 2, { template: 'freeform', config: { setting: '一間房間' }, max_rounds: 2 });
  // The others got new numbers, and each a fingerprint that is right for itself.
  record.events.splice(3, 1);
  for (const [index, event] of record.events.entries()) {
    event.seq = index + 1;
    event.hash = await eventHash(event);
  }
  record.head_hash = record.events.at(-1).hash;
  const result = await openBase(context).must('POST', '/api/verify', record);
  assert.deepEqual([result.ok, statusOf(result).chain], [false, 'failed']);
  assert.match(result.summary, /第 4 筆/);
});

test('a backup restores whole AEON without its keys', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 2, { template: 'harbor' });
  const secret = await base.key();
  await base.agent(secret, 'next');
  const backup = await base.must('GET', '/api/aeon/export');
  assert.equal(backup.tables.keys, undefined);
  const other = openBase(context);
  await other.must('POST', '/api/aeon/import', { backup });
  assert.equal((await other.must('GET', `/api/worlds/${id}`)).tasks.length, 2);
  assert.equal(await other.store.count('tasks', { status: 'claimed' }), 0);
  assert.equal((await other.must('POST', '/api/verify', await other.must('GET', `/api/worlds/${id}/export`))).ok, true);
  assert.equal((await other.admin('POST', '/api/aeon/import', { backup })).body.error.code, 'aeon_not_empty');
  await other.must('POST', '/api/aeon/import', { backup, replace: true });
  backup.tables.residents[0].name = '別人';
  assert.match((await other.admin('POST', '/api/aeon/import', { backup, replace: true })).body.error.message, /被改過/);
});
