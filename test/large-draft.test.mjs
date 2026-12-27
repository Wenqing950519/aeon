import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWorld } from '../src/core/worlds.mjs';
import { compileBatch } from '../src/store/d1-batch.mjs';
import { openBase } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

async function population(base, size) {
  const profiles = Array.from({ length: size }, (_, i) => ({ name: `Taylor ${i}`, training: [`Record ${i}`] }));
  const { members } = await base.must('POST', '/api/eras/living/import', { version: 1, profiles });
  return members.map(({ id }) => id);
}

async function draft(base, residents, research) {
  let reads = 0;
  const store = { ...base.store };
  store.commit = (operations) => {
    const statements = compileBatch(operations);
    assert.ok(statements.length < 150, `${statements.length} D1 statements for ${residents.length} seats`);
    return base.store.commit(operations);
  };
  for (const key of ['get', 'list', 'count', 'countBy']) {
    store[key] = (...params) => {
      reads++;
      return base.store[key](...params);
    };
  }
  const { world_id } = await createWorld({ ...base.ctx, store }, { name: 'Riverside', template: 'harbor', residents, research });
  assert.ok(reads <= 14, `${reads} store reads for ${residents.length} seats`);
  const { data } = await base.store.get('events', { world_id, kind: 'world_created' });
  assert.equal(data.seats.length, residents.length);
  assert.equal(new Set(data.seats.map(({ seat }) => seat)).size, residents.length);
  return data.seats;
}

test('144 residents and their samples fit in one world with bounded reads and no identity leakage', async (t) => {
  const base = openBase(t);
  const ids = await population(base, 144);
  const people = await draft(base, ids);
  assert.deepEqual(people.map((p) => p.resident_id), ids);
  assert.ok(people.every((p) => !p.persona && !p.core && !p.library));
  await base.must('POST', '/api/life', { residents: ids, enabled: true, grant: 8 });
  const [a, b, c] = ids;
  const { snapshot } = await base.must('POST', `/api/residents/${a}/snapshots`, {});
  await base.must('POST', `/api/residents/${a}/memory/reset`, {});
  for (const resident_id of [b, c]) {
    const agent = connection(base, await base.key({ type: 'life', resident_id }), 'sample');
    for (const source of ['roster', 'dropbox']) {
      const lesson = resident_id === c && source === 'dropbox' ? { text: 'Inspect roster' } : undefined;
      const receipt = await agent.read(await successful(agent.next()), source, source, { open_question: 'Inspect ' + source, lesson });
      await successful(agent.yieldLife(receipt));
    }
  }
  const copies = await draft(base, ids, { snapshots: { [a]: snapshot.id }, condition: 'full' });
  assert.equal(copies[0].sample, snapshot.id);
  const old = await base.store.get('memory_versions', { resident_id: copies[0].resident_id });
  assert.equal(old.items[0].text, 'Record 0');
  const taken = await base.store.get('snapshots', { id: copies[1].sample });
  assert.equal(taken.life.evidence.length, 2);
  assert.equal(taken.life.evidence[1].earlier_question, 'Inspect roster');
  const filtered = await base.store.get('snapshots', { id: copies[2].sample });
  assert.equal(filtered.life.evidence[1].earlier_question, undefined);
  assert.equal((await base.store.get('snapshots', { id: copies[3].sample })).life.evidence.length, 0);
  assert.ok(copies.every((p) => p.resident_id.startsWith('copy_')));
  assert.equal((await base.must('GET', '/api/life')).residents.length, 144);
  await assert.rejects(draft(base, ids, { snapshots: { [b]: snapshot.id } }), { code: 'snapshot_changed' });
  assert.equal(await base.store.count('worlds'), 2);
  assert.equal(await base.store.count('snapshots'), 144);
});

test('144 mixed sources retain source order, personal memories and blank starting points', async (t) => {
  const base = openBase(t);
  const people = await population(base, 48);
  const profiles = Array.from({ length: 48 }, (_, i) => ({ name: `Case ${i}`, persona: 'Buyer' }));
  await base.must('POST', '/api/eras', { name: 'Blank', kind: 'blank', initial: { count: 48 } });
  await base.must('POST', '/api/eras', { name: 'Pilot', kind: 'profiles', initial: { profiles } });
  const { eras: [, blank, pilot] } = await base.must('GET', '/api/eras?members=1');
  const ids = people.flatMap((id, i) => [id, blank.members[i].id, pilot.members[i].id]);
  const seats = await draft(base, ids);
  const versions = new Map((await base.store.list('memory_versions')).map((version) => [version.resident_id, version.items]));
  for (const [i, seat] of seats.entries()) {
    assert.equal(seat.era, [undefined, 'Blank', 'Pilot'][i % 3]);
    assert.ok(seat.resident_id.startsWith('copy_'));
    const memory = versions.get(seat.resident_id);
    if (i % 3 === 0) assert.equal(memory[0].text, `Record ${i / 3}`);
    else assert.deepEqual(memory, []);
  }
  const backup = await base.must('GET', '/api/aeon/export');
  const restored = openBase(t);
  await restored.must('POST', '/api/aeon/import', { backup });
  assert.equal(await restored.store.count('seats'), 144);
  assert.equal(await restored.store.count('research_copies'), 144);
});
