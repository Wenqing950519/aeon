// The number of rounds can change while a world goes on, and the world stops there and nowhere else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBase, runningWorld, world } from './helpers.mjs';

async function harbor(t, input) {
  const base = openBase(t);
  const { id } = await runningWorld(base, 2, { template: 'harbor', max_rounds: 5, ...input });
  const setRounds = (rounds) => base.admin('POST', `/api/worlds/${id}/rounds`, { max_rounds: rounds });
  const play = () => base.must('POST', `/api/worlds/${id}/demo-round`);
  const now = async () => { const { status, round, round_status: standing, limits } = await world(base, id); return [status, round, standing, limits.max_rounds]; };
  return { base, id, setRounds, play, now };
}

test('fewer rounds: the open one is played to its end, then the world stops', async (t) => {
  const { base, id, setRounds, play, now } = await harbor(t);
  await play();
  assert.deepEqual(await now(), ['running', 2, 'collecting', 5]);
  assert.equal((await setRounds(1)).body.error.code, 'invalid_input');
  assert.equal((await setRounds(2)).status, 200);
  assert.deepEqual(await now(), ['running', 2, 'collecting', 2]);
  await play();
  assert.deepEqual(await now(), ['limit_reached', 2, 'idle', 2]);
  assert.equal((await setRounds(4)).body.error.code, 'world_not_running');
  await base.must('POST', `/api/worlds/${id}/resume`, { max_rounds: 3 });
  assert.deepEqual(await now(), ['running', 3, 'collecting', 3]);
});

test('more rounds: the world goes on without a stop', async (t) => {
  const { setRounds, play, now } = await harbor(t, { max_rounds: 1 });
  await setRounds(2);
  await play();
  assert.deepEqual(await now(), ['running', 2, 'collecting', 2]);
});

test('between two rounds, a number that is already reached stops the world at once', async (t) => {
  const { setRounds, play, now } = await harbor(t, { mode: 'manual' });
  await play();
  assert.deepEqual(await now(), ['running', 1, 'idle', 5]);
  await setRounds(1);
  assert.deepEqual(await now(), ['limit_reached', 1, 'idle', 1]);
});

test('a paused world that has no round left stops when it goes on, and opens none too many', async (t) => {
  const { base, id, setRounds, play, now } = await harbor(t, { mode: 'manual' });
  await play();
  await base.must('POST', `/api/worlds/${id}/pause`, {});
  await setRounds(1);
  assert.deepEqual(await now(), ['paused', 1, 'idle', 1]);
  await base.must('POST', `/api/worlds/${id}/resume`, {});
  assert.deepEqual(await now(), ['limit_reached', 1, 'idle', 1]);
  assert.equal((await base.admin('POST', `/api/worlds/${id}/open-round`)).body.error.code, 'world_not_running');
});

test('the change is on the record, and both the record and a backup still hold together', async (t) => {
  const { base, id, setRounds, play } = await harbor(t);
  await setRounds(3);
  await setRounds(3);
  await play();
  const changes = await base.store.list('events', { where: { world_id: id, kind: 'world_rounds_changed' } });
  assert.deepEqual(changes.map(({ actor, data }) => [actor.kind, data.max_rounds]), [['admin', 3]]);
  const record = await base.must('GET', `/api/worlds/${id}/export`);
  assert.equal(record.limits.max_rounds, 3);
  assert.equal((await base.must('POST', '/api/verify', record)).confirmed, true);
  const other = openBase(t);
  await other.must('POST', '/api/aeon/import', { backup: await base.must('GET', '/api/aeon/export') });
  assert.equal((await world(other, id)).limits.max_rounds, 3);
});

test('where residents go on step by step, and where a world is over, there are no rounds to change', async (t) => {
  const { base, id, setRounds } = await harbor(t);
  await base.must('POST', `/api/worlds/${id}/finish`);
  assert.equal((await setRounds(6)).body.error.code, 'world_finished');
  const shop = await runningWorld(base, 1, { template: 'procurement' });
  assert.equal((await base.admin('POST', `/api/worlds/${shop.id}/rounds`, { max_rounds: 2 })).body.error.code, 'no_rounds');
});
