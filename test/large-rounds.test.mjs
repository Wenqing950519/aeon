import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setWorldLimit } from '../src/core/parallelism.mjs';
import { readGiven } from '../src/core/pieces.mjs';
import { exportRecord, verifyRecord } from '../src/core/record.mjs';
import { playRound } from '../src/core/script-player.mjs';
import { createWorld, settleWorld, startWorld } from '../src/core/worlds.mjs';
import { openBase, reprint, world } from './helpers.mjs';

async function town(base, count, template, options) {
  const profiles = Array.from({ length: count }, (_, i) => ({ name: 'Person ' + (i + 1), training: ['Journal ' + i] }));
  const { members } = await base.must('POST', '/api/eras/living/import', { profiles, version: 1 });
  const residents = members.map((item) => item.id);
  const { world_id } = await createWorld(base.ctx, { template, name: 'Town', mode: 'manual', seed: 44, residents, ...options });
  return world_id;
}

function monitor(store) {
  let reads = 0;
  for (const op of ['list', 'get', 'count', 'countBy']) {
    const call = store[op];
    store[op] = (...args) => { reads++; return call(...args); };
  }
  return () => {
    assert.ok(reads < 35, 'unexpected number of reads for a batch: ' + reads);
    reads = 0;
  };
}

const readRecord = async (ctx, id) => JSON.parse((await Array.fromAsync(await exportRecord(ctx, id))).join(''));

async function verify(ctx, id) {
  const record = await readRecord(ctx, id);
  const verdict = await verifyRecord(ctx, record);
  assert.equal(verdict.ok, true, verdict.summary);
  return record;
}

test('a mid-round change to the admission limit survives replay and cannot drift on restore', async (t) => {
  const base = openBase(t);
  const id = await town(base, 3, 'harbor', { parallelism: 1 });
  await startWorld(base.ctx, id);
  await setWorldLimit(base.ctx, id, { parallelism: 2 });
  const record = await verify(base.ctx, id);
  assert.equal(record.limits.parallelism, 2);
  const backup = await base.must('GET', '/api/aeon/export');
  backup.tables.worlds[0].limits.parallelism = 3;
  await reprint(backup);
  assert.equal((await openBase(t).admin('POST', '/api/aeon/import', { backup })).status, 422);
});

test('the record of the largest world is written a little at a time', async () => {
  const opening = { kind: 'world_created', data: { seats: [{ seat: 's01' }], limits: { max_rounds: 1000 } }, round: 0 };
  const decision = { kind: 'decision', data: { seat: 's01', memory_version: 'v1', memory_hash: 'unchanged' }, round: 999 };
  const log = new Array(144002).fill(decision);
  log[0] = opening;
  log[log.length - 1] = { kind: 'round_opened', data: {}, round: 1000 };
  // Somebody goes on in this world meanwhile, which belongs to the next record and not to this one. And one entry was
  // taken out by hand: the check has to find that, so the record leaves it as it is.
  const entries = [...log, decision].map((event, index) => ({ ...event, world_id: 'large', seq: index + 1, hash: `h${index + 1}` })).filter(({ seq }) => seq !== 500);
  const sizes = [];
  const store = {
    readAll: async () => [[{ id: 'large', state: {} }], [{ seq: log.length }]],
    async list(table, { where: { seq: { gt: after } }, limit }) {
      sizes.push(limit);
      const start = entries.findIndex(({ seq }) => seq > after);
      return start < 0 ? [] : entries.slice(start, start + limit);
    },
  };
  const record = await readRecord({ store, now: () => 0 }, 'large');
  assert.deepEqual([record.round, record.residents[0].memory_used.length, record.head_hash], [1000, 1, `h${log.length}`]);
  assert.deepEqual(record.events, entries.slice(0, -1));
  assert.ok(Math.max(...sizes) <= 1000, `read ${Math.max(...sizes)} entries at once`);
});

test('frozen seats and missing turns read the whole cohort in a bounded number of queries', async (t) => {
  const base = openBase(t);
  const id = await town(base, 12, 'harbor', { freeze_memory: true });
  const bounded = monitor(base.store);
  await startWorld(base.ctx, id);
  bounded();
  await settleWorld(base.ctx, id, { force: true });
  bounded();
  const record = await verify(base.ctx, id);
  assert.equal(record.events.find((e) => e.kind === 'round_settled').data.forced.length, 12);
});

test('144 residents take one shared round. Script never takes the held seat. Force settlement and replay retain all 144 memories', async (t) => {
  const base = openBase(t);
  const id = await town(base, 144, 'harbor', { freeze_memory: true, research: { condition: 'full' } });
  const bounded = monitor(base.store);
  await startWorld(base.ctx, id);
  bounded();
  const tasks = await base.store.list('tasks', { where: { world_id: id } });
  assert.equal(tasks[99].seat, 's100');
  const key = await base.key({ type: 'world', world_id: id });
  const { body } = await base.agent(key, 'next');
  assert.equal(body.you.seat, 's01');
  const measured = monitor(base.store);
  const played = await playRound(base.ctx, id);
  measured();
  assert.equal(played.played, 143);
  assert.equal(played.still_waiting, 1);
  assert.equal((await world(base, id)).round_status, 'collecting');
  await settleWorld(base.ctx, id, { force: true });
  measured();
  const record = await verify(base.ctx, id);
  const settled = record.events.find((event) => event.kind === 'round_settled');
  assert.deepEqual(settled.data.forced, ['s01']);
  assert.equal(record.residents.length, 144);
  assert.ok(record.residents.every((r) => r.memory_used.length === 1));
  const last = await base.store.get('tasks', { world_id: id, seat: 's144' });
  const given = await readGiven(base.store, last);
  assert.deepEqual([given.you.memory.items[0].text, given.view.people.length, given.you.learning], ['Journal 143', 144, false]);
  const backup = await base.must('GET', '/api/aeon/export');
  await openBase(t).must('POST', '/api/aeon/import', { backup });
});

test('multiple episode steps persist the last visible packet without a database read for each decision', async (t) => {
  const base = openBase(t);
  const id = await town(base, 12, 'procurement');
  await startWorld(base.ctx, id);
  const bounded = monitor(base.store);
  const result = await playRound(base.ctx, id);
  bounded();
  assert.ok(result.played >= 36);
  assert.equal((await world(base, id)).status, 'finished');
  const log = await verify(base.ctx, id);
  assert.equal(log.events.filter((e) => e.kind === 'step').length, result.played);
  const tasks = await base.store.list('tasks', { where: { world_id: id } });
  for (const task of tasks) assert.equal((await readGiven(base.store, task)).history.length + 1, task.result.steps.length);
});
