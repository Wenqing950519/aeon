import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashOf } from '../src/core/canonical.mjs';
import { freezeCorpus } from '../src/core/corpus.mjs';
import { batchPackets, buildPacket } from '../src/core/packet.mjs';
import { roundPrompt } from '../src/core/round-prompt.mjs';
import { previewCommand, transact } from '../src/core/tx.mjs';
import { draftWorld, startWorld } from '../src/core/worlds.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

const worldInput = (residents, research) => ({
  name: '港口交易', purpose: '採買 Delta 航運服務', template: 'harbor', residents, research, seed: 35,
});

async function play(base, residents, research, options = {}) {
  const { world: { id } } = await transact(base.ctx, (tx) => draftWorld(tx, { ...worldInput(residents, research), ...options }));
  await startWorld(base.ctx, id);
  const world = await base.store.get('worlds', { id });
  const tasks = await base.store.list('tasks', { where: { world_id: id }, order: 'seat' });
  const batch = await previewCommand(base.ctx, (tx) => batchPackets(tx, world, tasks));
  const packets = [];
  for (const task of tasks) {
    const single = await buildPacket(base.store, task);
    assert.deepEqual(single.you, batch.packet(task).you);
    packets.push(single);
  }
  return { id, packets, tasks };
}

// Synthetic approved rows isolate the bridge from how lessons are proposed and reviewed.
async function learned(base, owner, items) {
  const person = await base.store.get('residents', { id: owner });
  const created_at = new Date(base.clock.now).toISOString();
  await transact(base.ctx, async (tx) => {
    for (const [table, id, subject, text] of items) {
      const value = { text, score: 4, confidence: 84, lesson_id: 'private-provenance', version_id: person.head_version };
      tx.insert(table, { id, subject, resident_id: owner, created_at, value });
    }
  });
}

async function town(t) {
  const base = openBase(t);
  const [a, b, absent] = await addResidents(base.ctx, 3);
  await learned(base, a, [
    ['resident_beliefs', 'belief', '採買', '檢查契約'],
    ['entity_impressions', 'brand', 'Delta', '交貨迅速'],
    ['entity_impressions', 'other', 'Ozora', '別的品牌'],
    ['social_relations', 'friend', b, '一同出海'],
    ['social_relations', 'away', absent, '不在場的往事'],
  ]);
  await learned(base, b, [['resident_beliefs', 'secret', '採買', '另一席的想法']]);
  return { base, a, b };
}

test('living and sampled worlds retrieve only relevant, owned material and present relations by seat', async (t) => {
  const { base, a, b } = await town(t);
  const { snapshot: { fingerprint, ...sample } } = await base.must('POST', '/api/residents/' + a + '/snapshots', {});
  assert.equal(fingerprint, await hashOf(sample));
  assert.equal(sample.life.ledgers.relations.length, 2);
  const full = { condition: 'full', snapshots: { [a]: sample.id } };
  for (const study of [undefined, full]) {
    const { id, packets: [{ you }, second] } = await play(base, [a, b], study);
    assert.deepEqual(you.experience.beliefs.map((entry) => entry.id), ['belief']);
    assert.deepEqual(you.experience.impressions.map((entry) => entry.id), ['brand']);
    assert.deepEqual(you.experience.relations.map((entry) => entry.seat), [second.you.seat]);
    assert.doesNotMatch(JSON.stringify(you.experience), /private-provenance|res_|不在場|另一席/);
    assert.doesNotMatch(JSON.stringify(second.you), /交貨迅速|一同出海/);
    const prompt = await roundPrompt(base.ctx, id);
    assert.equal(prompt.people.length, 1);
    assert.match(prompt.prompt, /交貨迅速/);
    assert.doesNotMatch(prompt.prompt, /另一席/);
  }
  const reduced = await play(base, [a], { ...full, condition: 'no_preferences' });
  assert.doesNotMatch(JSON.stringify(reduced.packets), /交貨迅速|一同出海/);
  const baseline = await play(base, [a], { ...full, condition: 'baseline' });
  assert.equal(baseline.packets[0].you.experience, undefined);
  assert.equal(baseline.packets[0].you.life, undefined);
});

test('automatic samples are shared within one experiment, then frozen across later changes', async (t) => {
  const { base, a } = await town(t);
  const [one, two] = await transact(base.ctx, async (tx) => [
    await draftWorld(tx, worldInput([a], { condition: 'full' })),
    await draftWorld(tx, worldInput([a], { condition: 'baseline' })),
  ]);
  assert.equal(one.seats[0].sample, two.seats[0].sample);
  assert.equal(await base.store.count('snapshots'), 1);
  base.clock.minutes(1);
  await learned(base, a, [['entity_impressions', 'later', 'Delta', '交貨延遲']]);
  const old = await play(base, [a], { snapshots: { [a]: one.seats[0].sample } });
  assert.equal(old.packets[0].you.experience.impressions[0].text, '交貨迅速');
  const live = await play(base, [a]);
  assert.deepEqual(live.packets[0].you.experience.impressions.map((entry) => entry.text), ['交貨延遲']);
});

test('a live seat keeps the ledger position it held at claim time, including when two approvals share a timestamp', async (t) => {
  const { base, a } = await town(t);
  const { id, tasks: [task] } = await play(base, [a]);
  const key = await base.key({ type: 'world', world_id: id });
  const { body: claimed } = await base.agent(key, 'next');
  await base.must('POST', '/api/residents/' + a + '/memory/reset', {});
  await learned(base, a, [['entity_impressions', 'change', 'Delta', '貨運取消']]);
  const pinned = await buildPacket(base.store, await base.store.get('tasks', { id: task.id }));
  assert.equal(pinned.you.experience.impressions[0].text, '交貨迅速');
  assert.deepEqual(pinned.you.experience, claimed.you.experience);
  const after = await play(base, [a]);
  assert.equal(after.packets[0].you.experience.impressions[0].text, '貨運取消');
});

async function fixture(base) {
  const { corpus } = await freezeCorpus(base.ctx, {
    name: '航運資料', documents: [{ title: 'Delta 航運', text: 'Delta 提供全程冷藏服務。' }],
  });
  return corpus;
}

test('both sampled and blank seats receive only the assigned frozen pages, with no corpus trace for controls', async (t) => {
  const base = openBase(t);
  const [a] = await addResidents(base.ctx, 1);
  await base.must('POST', '/api/eras', { name: '空白', kind: 'blank', initial: { count: 1 } });
  const { eras: [, blank] } = await base.must('GET', '/api/eras?members=1');
  const b = blank.members[0].id;
  const { id: corpus_id, corpus_hash } = await fixture(base);
  const { snapshot } = await base.must('POST', '/api/residents/' + a + '/snapshots', { corpus_id });
  assert.equal(snapshot.life.corpus_hash, corpus_hash);
  const snapshots = { [a]: snapshot.id };
  const inherited = await play(base, [a, b], { snapshots });
  assert.equal(inherited.packets[0].you.experience.corpus.corpus_hash, corpus_hash);
  assert.equal(inherited.packets[1].you.experience, undefined);
  const masked = await play(base, [a], { snapshots, exposed: [] });
  assert.equal(masked.packets[0].you.experience, undefined);
  const { id, packets: [control, exposed] } = await play(base, [a, b], { snapshots, corpus_id, exposed: [b] });
  assert.equal(control.you.experience, undefined);
  assert.doesNotMatch(JSON.stringify(control), /corpus|冷藏/);
  const { corpus } = exposed.you.experience;
  assert.equal(corpus.corpus_hash, corpus_hash);
  assert.equal(corpus.corpus_id, corpus_id);
  assert.ok(corpus.excerpts[0].id);
  assert.match(corpus.excerpts[0].text, /冷藏/);
  const { data } = await base.store.get('events', { world_id: id, kind: 'world_created' });
  assert.deepEqual(data.settings.research.exposed, [exposed.you.seat]);
  assert.equal(data.settings.research.corpus_hash, corpus_hash);
  const baseline = await play(base, [a], { snapshots, condition: 'baseline', corpus_id });
  assert.doesNotMatch(JSON.stringify(baseline.packets), /corpus|冷藏/);
  const backup = await base.must('GET', '/api/aeon/export');
  const restored = openBase(t);
  await restored.must('POST', '/api/aeon/import', { backup });
  const task = await restored.store.get('tasks', { id: exposed.task.id });
  assert.deepEqual((await buildPacket(restored.store, task)).you.experience.corpus, corpus);
});

test('corpus selection is confined to the current space and rejects stale or ambiguous assignments atomically', async (t) => {
  const base = openBase(t);
  const [a, b] = await addResidents(base.ctx, 2);
  const { id: corpus_id } = await fixture(base);
  const elsewhere = openBase(t);
  const [resident] = await addResidents(elsewhere.ctx, 1);
  const study = worldInput([resident], { corpus_id });
  assert.equal((await elsewhere.admin('POST', '/api/worlds', study)).status, 409);
  for (const research of [{ exposed: [a] }, { corpus_id, exposed: [b] }, { corpus_id, exposed: [a, a] }]) {
    assert.equal((await base.admin('POST', '/api/worlds', worldInput([a], research))).status, 422);
  }
  for (const system of [base, elsewhere]) {
    assert.equal(await system.store.count('snapshots'), 0);
    assert.equal(await system.store.count('worlds'), 0);
  }
});

test('a single approved reading cannot bypass the exposure filter through memory, a belief or an older cross-linked op', async (t) => {
  const { base, id } = await firstMorning(t, { resident: { auto_approve: true } });
  const { book } = await base.must('POST', '/api/library', { title: '航運', text: 'Delta 貨運的冷藏條件。' });
  const { code } = await base.must('POST', '/api/explorations', { resident_ids: [id], grant: 6, minutes: 20 });
  const { key } = await successful(base.agent('', 'connect', { code }));
  const reader = connection(base, key, 'reader');
  const impression = { kind: 'impression', subject: 'Delta', score: 2, confidence: 75 };
  const belief = { ...impression, kind: 'belief', subject: '採買' };
  const read = async (action, text, ops) => {
    const tool = { action: 'library', book_id: book.id };
    const step = await successful(reader.prepare(await successful(reader.next()), action, undefined, { kind: 'discover', tool }));
    const receipt = await successful(reader.commit(step, { lesson: { text, ops, page_ref: step.material.page_ref } }));
    assert.equal(receipt.lesson.status, 'approved');
  };
  await read('first', '要核對極地運送條款。', [belief, impression]);
  await read('second', '冷藏評價很好。', [impression]);
  const { snapshot } = await base.must('POST', '/api/residents/' + id + '/snapshots', {});
  const snapshots = { [id]: snapshot.id };
  for (const research of [undefined, { snapshots }]) {
    const { packets: [{ you }] } = await play(base, [id], research);
    assert.equal(you.experience.impressions[0].text, '冷藏評價很好。');
    assert.equal(you.experience.beliefs[0].text, '要核對極地運送條款。');
    assert.deepEqual(you.memory.items, []);
  }
  const masked = await play(base, [id], { snapshots, condition: 'no_preferences' });
  assert.doesNotMatch(JSON.stringify(masked.packets), /極地運送|冷藏評價/);
  const path = '/api/residents/' + id;
  assert.equal((await base.must('GET', path)).memory.items.length, 2);
  await base.must('POST', path + '/comparisons', { snapshot_id: snapshot.id });
  const { reports: [report], snapshots: [original] } = await base.must('GET', path + '/snapshots');
  assert.equal(original.contents.same.includes('same_without_preferences'), false);
  assert.equal(report.limitations.includes('imported_left'), false);
  assert.equal(report.removed.impressions, 2);
  const backup = await base.must('GET', '/api/aeon/export');
  await openBase(t).must('POST', '/api/aeon/import', { backup });
});

test('matching considers only visible text, never private roles, field names or embedded Latin substrings', async (t) => {
  const base = openBase(t);
  const [a, b] = await addResidents(base.ctx, 2);
  for (const owner of [a, b]) {
    await learned(base, owner, [
      ['entity_impressions', owner + '-role', 'Delta', '甲公司'],
      ['entity_impressions', owner + '-key', 'people', '乙公司'],
      ['entity_impressions', owner + '-part', 'Tale', '丙公司'],
      ['entity_impressions', owner + '-word', '青竹', '丁公司'],
    ]);
  }
  for (const research of [undefined, {}]) {
    const { packets: [one, two] } = await play(base, [a, b], research, {
      template: 'freeform', purpose: 'Talent', config: { setting: '青竹提供服務', roles: { [b]: '曾聽過Ｄｅｌｔａ品牌' } },
    });
    const subjects = ({ you }) => you.experience.impressions.map((row) => row.subject).sort();
    assert.deepEqual(subjects(one), ['青竹']);
    assert.deepEqual(subjects(two), ['Delta', '青竹']);
  }
});

test('a vendor matches only after this resident actually observes the catalogue', async (t) => {
  const base = openBase(t);
  const [a] = await addResidents(base.ctx, 1);
  await learned(base, a, [['entity_impressions', 'vendor', 'Cobalt Compute', '售後良好']]);
  const { id, packets: [first] } = await play(base, [a], {}, { template: 'procurement' });
  assert.equal(first.you.experience, undefined);
  const key = await base.key({ type: 'world', world_id: id });
  const { task } = await successful(base.agent(key, 'next'));
  await successful(base.agent(key, 'act', { task_id: task.id, step: 1, action: { kind: 'catalog', category: 'cloud' } }));
  const peek = await successful(base.agent(key, 'next'));
  assert.equal(peek.you.experience.impressions[0].id, 'vendor');
});

test('a legacy sample stays empty and a mismatched seat or memory cannot be used as a packet basis', async (t) => {
  const base = openBase(t);
  const [a, b] = await addResidents(base.ctx, 2);
  const { snapshot } = await base.must('POST', '/api/residents/' + a + '/snapshots', {});
  assert.equal(snapshot.life.ledgers, undefined);
  await learned(base, a, [['entity_impressions', 'later', 'Delta', '後來才學到']]);
  const { packets, tasks } = await play(base, [a, b], { snapshots: { [a]: snapshot.id } });
  assert.equal(packets[0].you.experience, undefined);
  const wrong = { basis: { memory_version: packets[1].you.memory.version_id } };
  await assert.rejects(buildPacket(base.store, tasks[0], wrong), { code: 'snapshot_changed' });
  await assert.rejects(buildPacket(base.store, { ...tasks[0], seat: tasks[1].seat }), { code: 'snapshot_changed' });
});

test('a single private carry reads its material once, using the exact memory named in the copied task', async (t) => {
  const base = openBase(t);
  const [a, b] = await addResidents(base.ctx, 2);
  const { id: corpus_id } = await fixture(base);
  const { id } = await play(base, [a, b], { corpus_id, exposed: [a] });
  let reads = 0;
  const { store } = base;
  const counted = {
    ...store,
    async list(table, options) {
      if (table === 'corpus_pages') reads++;
      return store.list(table, options);
    },
    async readAll(queries) {
      reads += queries.filter(({ table }) => table === 'corpus_pages').length;
      return store.readAll(queries);
    },
  };
  const { prompt, people } = await roundPrompt({ ...base.ctx, store: counted }, id);
  assert.equal(people.length, 1);
  assert.match(prompt, /冷藏/);
  assert.ok(prompt.includes(people[0].memory_version.slice(-4)));
  assert.equal(reads, 1);
});

test('different inherited corpora stay private in one bounded batch, with each snapshot digest checked', async (t) => {
  const base = openBase(t);
  const residents = await addResidents(base.ctx, 4);
  const snapshots = {};
  const wanted = [];
  for (const [i, id] of residents.entries()) {
    const documents = [{ title: '航運', text: '專屬讀物 ' + i }];
    const { corpus } = await freezeCorpus(base.ctx, { name: '專題 ' + i, documents });
    const { snapshot } = await base.must('POST', '/api/residents/' + id + '/snapshots', { corpus_id: corpus.id });
    snapshots[id] = snapshot.id;
    wanted.push(corpus.corpus_hash);
  }
  const { id, tasks } = await play(base, residents, { snapshots });
  const world = await base.store.get('worlds', { id });
  const calls = [];
  const store = { ...base.store };
  for (const op of ['get', 'list']) {
    store[op] = (table, arg) => {
      if (['corpora', 'corpus_pages'].includes(table)) calls.push(table);
      return base.store[op](table, arg);
    };
  }
  const batch = await previewCommand({ ...base.ctx, store }, (tx) => batchPackets(tx, world, tasks));
  const readings = tasks.map((task) => batch.packet(task).you.experience.corpus);
  assert.deepEqual(readings.map((row) => row.corpus_hash), wanted);
  assert.deepEqual(readings.map((row) => row.excerpts[0].text), residents.map((_, i) => '專屬讀物 ' + i));
  assert.deepEqual(calls, ['corpora', 'corpus_pages']);
});
