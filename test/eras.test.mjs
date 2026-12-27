import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBase, reprint } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

const add = async (base, name, kind) => (await base.must('POST', '/api/eras', { name, kind })).era;
const change = (base, era, op, data) => base.must('POST', `/api/eras/${era.id}/${op}`, { version: era.version, ...data });
const role = { name: '歸雁', persona: '愛看潮汐。', core: { role: '船長' } };
test('living imports append English priors, 144 can rotate in one selection and a failed batch retires atomically', async (t) => {
  const base = openBase(t);
  const living = { id: 'living', version: 1 };
  const append = (start, count) => change(base, living, 'import', { batch: `Wave ${start}`,
    profiles: Array.from({ length: count }, (_, i) => ({ name: `Sky ${i + start}`, persona: 'Patient',
      preferences: ['Prefer walking'], training: ['Read the tide tables'] })) });
  const list = () => base.must('GET', '/api/life').then((data) => data.residents);
  const first = (await append(1, 24)).members;
  const id = first[0].id;
  const before = await base.must('GET', `/api/residents/${id}`);
  assert.deepEqual(before.memory.items.map((r) => r.text), ['Prefer walking', 'Read the tide tables']);
  await append(25, 24);
  assert.equal((await list()).length, 48);
  await assert.rejects(change(base, living, 'import', { profiles: [role, { name: '' }] }));
  await append(49, 96);
  assert.deepEqual(await base.must('GET', `/api/residents/${id}`), before);
  const residents = (await list()).map((r) => r.resident_id);
  assert.equal(residents.length, 144);
  await base.must('POST', '/api/life', { residents, grant: 1, enabled: true });
  await base.must('POST', '/api/life', { residents: residents.slice(0, 48), enabled: true, exclusive: true });
  assert.equal((await list()).filter((row) => row.enabled).length, 48);
  const ids = first.map((r) => r.id);
  await assert.rejects(change(base, living, 'extract', { ids: [...ids, 'missing'] }));
  assert.equal((await list()).length, 144);
  await change(base, living, 'extract', { ids });
  assert.equal((await list()).length, 120);
  assert.equal((await base.must('GET', `/api/residents/${id}`)).resident.status, 'retired');
  const backup = await base.must('GET', '/api/aeon/export');
  await openBase(t).must('POST', '/api/aeon/import', { backup });
});

test('new sources can start with members in the same transaction', async (t) => {
  const base = openBase(t);
  const create = (data) => base.must('POST', '/api/eras', { name: '港灣', kind: 'blank', ...data });
  await assert.rejects(create({ initial: { profiles: [role] } }));
  const { era } = await create({ initial: { count: 60 } });
  assert.equal(era.count, 60);
  assert.equal(era.version, 2);
  assert.equal((await base.must('GET', '/api/eras?members=1')).eras[1].members.length, 60);
  const backup = await base.must('GET', '/api/aeon/export');
  await openBase(t).must('POST', '/api/aeon/import', { backup });
});

test('continuous residents use one just-in-time step only when explicitly enabled and never overrun a key', async (t) => {
  const { base, id, configure, detail } = await firstMorning(t, { steps: 0, settings: { continuous: true } });
  const { secret } = await base.must('POST', '/api/keys', { label: '上限', scope: { type: 'life', resident_id: id }, step_limit: 2 });
  const agent = connection(base, secret, 'loop');
  const first = await successful(agent.next());
  assert.equal(first.continuous, true);
  assert.equal((await detail()).life.granted, 0);
  for (const source of ['studio', 'market']) {
    const receipt = await agent.read(await successful(agent.next()), source, source);
    assert.equal(receipt.remaining, 0);
    await successful(agent.yieldLife(receipt));
  }
  assert.equal((await successful(agent.next())).status, 'budget_end');
  assert.equal((await detail()).life.granted, 2);
  const backup = await base.must('GET', '/api/aeon/export');
  const fresh = openBase(t);
  await fresh.must('POST', '/api/aeon/import', { backup });
  assert.equal((await fresh.must('GET', '/api/life')).residents[0].status, 'ready');
  await configure({ continuous: false });
  assert.equal((await detail()).life.status, 'budget_end');
});

const profile = (base, era) => change(base, era, 'import', { profiles: [role] });

test('eras are dynamic, imports are atomic, stale writes and deletion of the living era fail closed', async (t) => {
  const base = openBase(t);
  const index = () => base.must('GET', '/api/eras');
  const { eras: [living] } = await index();
  assert.equal(living.id, 'living');
  const a = await add(base, '第一季', 'profiles');
  const b = await add(base, '第二季', 'profiles');
  const c = await add(base, '原始條件', 'blank');
  assert.equal((await index()).eras.length, 4);
  await assert.rejects(add(base, '紀元一', 'blank'));
  await assert.rejects(change(base, living, 'delete', { name: living.name }));
  await assert.rejects(change(base, a, 'import', { profiles: [role, { ...role, memory: ['不可帶入'] }] }));
  await assert.rejects(profile(base, c));
  assert.equal((await index()).eras[1].count, 0);
  const loaded = await profile(base, a);
  const other = await profile(base, b);
  await assert.rejects(profile(base, a));
  await assert.rejects(change(base, loaded.era, 'extract', { ids: [other.members[0].id] }));
  const removed = await change(base, loaded.era, 'extract', { ids: [loaded.members[0].id] });
  assert.equal(removed.era.count, 0);
  assert.equal(removed.profiles[0].name, role.name);
  const renamed = await change(base, removed.era, 'rename', { name: '新一期' });
  await assert.rejects(change(base, renamed.era, 'delete', { name: a.name }));
  await change(base, renamed.era, 'delete', { name: '新一期' });
  assert.equal((await index()).eras.length, 3);
  assert.equal((await base.must('GET', '/api/residents')).residents.length, 0);
  assert.equal((await base.must('GET', '/api/life')).residents.length, 0);
});

test('mixed worlds use disposable seats. Research credentials, memory, chat and backups stay isolated after deletion', async (t) => {
  const { base, id, detail } = await firstMorning(t);
  const actors = await profile(base, await add(base, '訪談稿', 'profiles'));
  const blanks = await change(base, await add(base, '空白起點', 'blank'), 'import', { count: 3 });
  const cast = actors.members[0].id;
  const slot = blanks.members[0].id;
  const before = await detail();
  const path = '/api/worlds';
  const create = (residents) => base.must('POST', path, { name: '同場', residents, template: 'harbor' });
  for (const resident_id of [cast, slot]) {
    await assert.rejects(base.must('POST', '/api/life', { residents: [resident_id], enabled: true, grant: 10 }));
    await assert.rejects(base.must('POST', '/api/keys', { scope: { type: 'life', resident_id }, label: '拒絕' }));
  }
  const first = await create([id, cast, slot]);
  const second = await create([cast, slot]);
  assert.ok(first.world.id.startsWith('lab_'));
  assert.equal(new Set([...first.people, ...second.people].map((p) => p.resident_id)).size, 5);
  for (const w of [first, second]) assert.ok(w.people.every((p) => p.resident_id.startsWith('copy_')));
  await change(base, actors.era, 'delete', { name: actors.era.name });
  await assert.rejects(create([cast, slot]));
  await base.must('POST', `${path}/${second.world.id}/start`);
  const global = await base.key({ type: 'all' });
  assert.ok(!(await successful(base.agent(global, 'next'))).task);
  const agents = await Promise.all(second.people.map(() => base.key({ type: 'world', world_id: second.world.id })));
  const packets = await Promise.all(agents.map((k) => successful(base.agent(k, 'next'))));
  assert.deepEqual(packets.map((p) => p.you.persona).sort(), ['', role.persona]);
  assert.ok(packets.every(({ you }) => !you.life && you.memory.items.length === 0));
  assert.deepEqual(await detail(), before);
  const backup = await base.must('GET', '/api/aeon/export');
  const fresh = openBase(t);
  await fresh.must('POST', '/api/aeon/import', { backup });
  assert.equal((await fresh.must('GET', '/api/eras')).eras.length, 2);
  assert.equal((await fresh.must('GET', `${path}/${second.world.id}`)).people.length, 2);
  backup.tables.blank_seats[0].era_id = 'living';
  await reprint(backup);
  await assert.rejects(fresh.must('POST', '/api/aeon/import', { backup, replace: true }));
});
