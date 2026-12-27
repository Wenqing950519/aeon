import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendResidents } from '../src/core/residents.mjs';
import { transact } from '../src/core/tx.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

const path = '/api/explorations';
const goal = '閱讀並實踐博弈論，試著找出合作的條件。';

test('individual instructions reach only the selected resident on this visit', async (t) => {
  const base = openBase(t);
  const [a, b, c] = await addResidents(base.ctx, 3);
  const other = '去菜園觀察葉子顏色。';
  const options = { minutes: 120, time_first: true, resident_ids: [a, b, c] };
  const instructions = { [a]: goal, [c]: other };
  const made = await base.must('POST', path, { ...options, instructions: { ...instructions, [b]: '  ' } });
  const url = path + '/' + made.session.id;
  assert.deepEqual(made.session.instructions, instructions);
  const login = await successful(base.agent('', 'connect', { code: made.code }));
  const agent = connection(base, login.key, 'district');
  const common = [login.exploration, await successful(base.agent(login.key, 'status')), await base.must('GET', path)];
  for (const item of common) {
    assert.ok(!JSON.stringify(item).includes(goal));
    assert.ok(!JSON.stringify(item).includes(other));
  }
  for (const id of [a, b, c]) {
    const packet = await successful(agent.next({ request_id: id, resident_id: id }));
    assert.equal(packet.discovery.instruction, instructions[id] ?? '');
    assert.ok(!JSON.stringify(packet).includes(id === a ? other : goal));
    assert.equal(packet.discovery.reading_hint, '');
    assert.deepEqual(packet.capabilities, ['offline']);
    await successful(agent.yieldLife(packet));
  }
  await base.must('POST', url + '/stop');
  assert.deepEqual((await base.must('GET', url)).session.instructions, instructions);
  const restored = openBase(t);
  await restored.must('POST', '/api/aeon/import', { backup: await base.must('GET', '/api/aeon/export') });
  assert.deepEqual((await restored.must('GET', url)).session.instructions, instructions);
  const fresh = await base.must('POST', path, options);
  const auth = await successful(base.agent('', 'connect', { code: fresh.code }));
  const clean = await successful(connection(base, auth.key, 'later').next({ resident_id: a }));
  assert.equal(clean.discovery.instruction, '');
  assert.ok(!JSON.stringify(clean).includes(goal));
});

test('bad instructions fail before issuing a visit or changing resident state', async (t) => {
  const base = openBase(t);
  const [a, b] = await addResidents(base.ctx, 2);
  const options = { minutes: 30, time_first: true, resident_ids: [a] };
  for (const instructions of ['bad', [], { [b]: goal }, { [a]: 3 }, { [a]: '字'.repeat(1001) }, { [a]: null }]) {
    assert.equal((await base.admin('POST', path, { ...options, instructions })).status, 422);
  }
  assert.equal((await base.admin('POST', path, { ...options, instructions: { [a]: goal }, reading_hint: '舊題目' })).status, 422);
  assert.equal(await base.store.count('keys'), 0);
  assert.equal(await base.store.count('lives'), 0);
});

test('200 individual directions fit the roster without filling the shared clock or activity log', async (t) => {
  const base = openBase(t);
  const profiles = Array.from({ length: 200 }, (_, i) => ({ name: '居民' + (i + 1) }));
  const { members } = await transact(base.ctx, (tx) => appendResidents(tx, { profiles }));
  const resident_ids = members.map(({ id }) => id);
  const instructions = Object.fromEntries(resident_ids.map((id) => [id, id.padEnd(1000, '讀')]));
  const { session } = await base.must('POST', path, { resident_ids, minutes: 20, time_first: true, instructions });
  assert.equal(session.instruction_count, 200);
  const clock = await base.store.get('settings', { key: 'explore:' + session.id });
  assert.ok(!JSON.stringify(clock).includes('讀'.repeat(100)));
  assert.ok(!JSON.stringify(await base.store.list('events')).includes('讀'.repeat(100)));
  const url = path + '/' + session.id;
  await base.must('POST', url + '/stop');
  assert.deepEqual((await base.must('GET', url)).session.instructions, instructions);
});
