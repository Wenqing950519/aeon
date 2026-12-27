// Run with node --test review/rounds/05/time-first.mjs. Uses only isolated stores.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase } from '../../../test/helpers.mjs';
import { connection, successful } from '../../../test/life-helpers.mjs';

test('two-hour cutoffs and restoration with a shared allowance', async (t) => {
  const base = openBase(t);
  const resident_ids = await addResidents(base.ctx, 24);
  const one = resident_ids[0];
  await base.must('POST', '/api/life', { residents: [one], enabled: true, grant: 7 });
  const options = { minutes: 120, resident_ids, time_first: true };
  const { session, code } = await base.must('POST', '/api/explorations', options);
  const inspect = async () => (await base.must('GET', '/api/explorations/' + session.id)).session;
  const { key } = await successful(base.agent('', 'connect', { code }));
  const agent = connection(base, key, 'early');
  base.clock.minutes(2);
  assert.equal((await inspect()).status, 'waiting');
  for (let i = 0; i < 24; i++) {
    if (i === 12) base.clock.minutes(1);
    const packet = await successful(agent.next({ resident_id: resident_ids[i], request_id: 'read-' + i, max_steps: 1 }));
    assert.equal(packet.resident_id, resident_ids[i], String(i) + ' ' + packet.status);
    const done = await agent.read(packet, 'story-' + i, 'library');
    await successful(agent.yieldLife(done));
  }
  const after = await inspect();
  assert.equal(after.steps_used, 24);
  assert.equal(after.remaining_seconds, 7140);
  base.clock.minutes(108);
  assert.equal((await inspect()).status, 'active');
  base.clock.minutes(1);
  assert.equal((await inspect()).status, 'wrapping');
  assert.equal((await successful(agent.next({ request_id: 'late' }))).status, 'wrapping');
  base.clock.minutes(10);
  assert.equal((await inspect()).status, 'ended');
  const restored = openBase(t);
  restored.clock.now = base.clock.now;
  const backup = await base.must('GET', '/api/aeon/export');
  const result = await restored.must('POST', '/api/aeon/import', { backup });
  assert.ok(result.imported);
  const lives = await restored.store.list('lives');
  assert.equal(lives.filter((life) => life.enabled).length, 1);
  assert.equal(lives.find((life) => life.resident_id === one).remaining, 7);
  assert.equal(await restored.store.count('life_actions'), 24);
});
