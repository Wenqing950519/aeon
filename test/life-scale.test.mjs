import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listKeys } from '../src/core/keys.mjs';
import { configureLife, lifeOverview } from '../src/core/life-state.mjs';
import { listResidents, residentDetail, residentWorlds } from '../src/core/resident-lists.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

function trackReads(store) {
  const calls = [];
  for (const name of ['get', 'count', 'list', 'countBy']) {
    const original = store[name];
    if (!original) continue;
    store[name] = (...args) => {
      calls.push(`${name} ${args[0]}`);
      return original(...args);
    };
  }
  return calls;
}

test('a 24 + 24 opening needs a bounded number of reads and cannot partly apply a bad selection', async (t) => {
  const base = openBase(t);
  const residents = await addResidents(base.ctx, 48);
  const reads = trackReads(base.store);
  await configureLife(base.ctx, { residents, grant: 9, enabled: true });
  assert.ok(reads.length <= 6, `${reads.length} reads for one batch`);
  reads.length = 0;
  const list = await lifeOverview(base.ctx);
  // The residents, their lives, whether AEON is paused, how many at once, and the connections: once each, however many live here.
  assert.ok(reads.length <= 5 && !reads.includes('list life_actions'), reads.join(', '));
  assert.equal(list.residents.length, 48);
  assert.ok(list.residents.every((row) => row.status === 'ready' && row.remaining === 9));
  const bad = await base.admin('POST', '/api/life', { residents: [...residents, 'missing'], grant: 4 });
  assert.equal(bad.status, 404);
  assert.deepEqual(await base.must('GET', '/api/life'), list);
  reads.length = 0;
  const roster = await listResidents(base.ctx);
  assert.ok(reads.length <= 8, `${reads.length} roster reads for 48 residents`);
  assert.equal(roster.residents.length, 48);
  assert.equal(reads.filter((row) => row.endsWith(' tasks')).length, 2);
  const url = '/api/aeon/events?kind=life_configured&limit=10';
  const first = await base.must('GET', url);
  const second = await base.must('GET', `${url}&after=${first.last_seq}`);
  assert.equal(first.has_more, true);
  assert.equal(first.events.length + second.events.length, 20);
  assert.ok([...first.events, ...second.events].every((event) => event.kind === 'life_configured'));
  assert.ok(second.events[0].seq > first.last_seq);
  assert.deepEqual((await base.must('GET', '/api/aeon/events?kind=assignment_reported')).events, []);
});

test('a resident with several worlds retains their individual totals without a query per world', async (t) => {
  const base = openBase(t);
  const [id, other] = await addResidents(base.ctx, 2);
  for (let i = 0; i < 4; i++) {
    const { world } = await base.must('POST', '/api/worlds', { name: '港口' + i, template: 'harbor', residents: [id, other], max_rounds: 1 });
    await base.must('POST', `/api/worlds/${world.id}/start`, {});
    await base.must('POST', `/api/worlds/${world.id}/demo-round`, {});
  }
  const reads = trackReads(base.store);
  const person = await residentDetail(base.ctx, id);
  assert.deepEqual([person.counts.tasks_done, person.worlds.length], [4, 4]);
  assert.equal(reads.filter((row) => row.endsWith(' worlds')).length, 1);
  const { worlds } = await residentWorlds(base.ctx, id);
  assert.deepEqual(worlds.map(({ name, tasks_done: done, rounds }) => [name, done, rounds.length]), [3, 2, 1, 0].map((i) => ['港口' + i, 1, 1]));
  assert.equal(reads.filter((row) => row.endsWith(' worlds')).length, 2);
  const roster = async () => (await listResidents(base.ctx)).residents.map(({ tasks_done: done, days }) => [done, days.at(-1), days.reduce((sum, count) => sum + count, 0)]);
  assert.deepEqual(await roster(), [[4, 4, 4], [4, 4, 4]]);
  assert.ok(!reads.some((row) => row.endsWith(' events')), 'no log is read');
  base.clock.minutes(16 * 24 * 60);
  assert.deepEqual(await roster(), [[4, 0, 0], [4, 0, 0]]);
});

test('the connection list retrieves usage and each recent history in bulk, even for revoked keys', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  await base.must('POST', '/api/life', { residents: [id], grant: 14, enabled: true });
  for (const label of ['morning', 'night']) {
    const scope = { type: 'life', resident_id: id };
    const { secret, key } = await base.must('POST', '/api/keys', { label, scope });
    const client = connection(base, secret, label);
    let point = await successful(client.next());
    for (let i = 0; i < 7; i++) {
      point = await client.read(point, label + i, i % 2 ? 'radio' : 'roster');
      base.clock.minutes(1);
    }
    await base.must('POST', `/api/keys/${key.id}/revoke`);
  }
  for (let n = 0; n < 8; n++) await base.key();
  const reads = trackReads(base.store);
  const { keys } = await listKeys(base.ctx);
  assert.ok(reads.length <= 6, `${reads.length} reads for ${keys.length} keys`);
  for (const row of keys.filter((key) => key.scope.type === 'life')) {
    assert.equal(row.status, 'revoked');
    assert.equal(row.steps_used, 7);
    assert.equal(row.life_recent.length, 5);
    assert.equal(row.life_recent[0].title, '志工排班表');
    assert.ok(row.life_recent.every((item) => item.client === row.label));
  }
});
