import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lifeBrief } from '../public/js/life-brief.mjs';
import { addResidents, openBase, ORIGIN } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

test('credential-shaped text cannot enter a handoff label, question, lesson, profile or receipt', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  await base.must('POST', '/api/life', { residents: [id], enabled: true, grant: 2 });
  const token = await base.key({ type: 'life', resident_id: id });
  const a = connection(base, token, 'visit');
  const marker = 'aeon_' + 'x'.repeat(32);
  const refused = async (reply) => {
    const { status, body } = await reply;
    assert.equal(status, 422);
    assert.ok(!JSON.stringify(body).includes(marker));
  };
  for (const field of ['client', 'model', 'request_id']) await refused(a.next({ [field]: marker }));
  await refused(base.admin('PATCH', `/api/residents/${id}`, { persona: '個性 ' + marker }));
  const packet = await successful(a.next());
  await refused(a.prepare(packet, marker, 'roster'));
  await refused(a.prepare(packet, 'read', 'roster', { [marker]: true }));
  const step = await successful(a.prepare(packet, 'read', 'roster'));
  await refused(a.commit(step, { lesson: { text: marker } }));
  await refused(a.commit(step, { open_question: marker }));
  await successful(a.commit(step));
  for (const path of ['/api/aeon/export', '/api/keys']) {
    const saved = JSON.stringify(await base.must('GET', path));
    assert.ok(!saved.includes(marker) && !saved.includes(token));
  }
});

test('selected residents are a fixed life key boundary across visits, status, retries and new arrivals', async (t) => {
  const base = openBase(t);
  const [other, a, b] = await addResidents(base.ctx, 3);
  const group = [b, a];
  const scope = { type: 'life', resident_ids: group };
  const { secret, key, recipes } = await base.must('POST', '/api/keys', { label: '小組', scope, step_limit: 7 });
  assert.deepEqual(key.scope.resident_ids, group);
  assert.deepEqual(key.scope.resident_names, ['居民3', '居民2']);
  const recipient = connection(base, secret, 'group');
  const { resident } = await base.must('POST', '/api/residents', { name: '新加入' });
  await base.must('POST', '/api/life', { residents: [resident.id, other, a, b], enabled: true, grant: 8 });
  const status = await successful(base.agent(secret, 'status'));
  assert.equal(status.life.ready, 2);
  assert.deepEqual(status.key.scope.resident_ids, group);
  for (const args of [{ resident_id: other }, { resident_ids: [a, other] }, { resident_id: resident.id }]) {
    const answer = await recipient.next(args);
    assert.equal(answer.body.error?.code, 'life_scope');
  }
  const first = await successful(recipient.next({ resident_ids: [b] }));
  assert.equal(first.resident_id, b);
  const wrong = await recipient.prepare({ ...first, resident_id: other }, 'wrong', 'radio');
  assert.equal(wrong.body.error.code, 'life_scope');
  await successful(recipient.yieldLife(first));
  const names = [];
  for (let i = 0; i < 7; i++) {
    const who = await successful(recipient.next({ request_id: 'shift-' + i }));
    names.push(who.resident_id);
    const saved = await recipient.read(who, 'day-' + i, 'radio');
    await successful(recipient.yieldLife(saved));
    base.clock.minutes(1);
  }
  assert.deepEqual(new Set(names), new Set(group));
  assert.equal((await successful(recipient.next())).status, 'budget_end');
  const bystander = (await base.must('GET', '/api/life')).residents.filter((person) => !group.includes(person.resident_id));
  assert.ok(bystander.every((row) => row.remaining === 8 && !row.connection));
  const brief = lifeBrief({ origin: ORIGIN, residents: group, steps: 7, request: 'day' });
  for (const text of [brief, JSON.stringify(recipes.find(({ surface }) => surface === 'prompt'))]) {
    assert.ok(text.includes(a) && text.includes(b) && !text.includes(other));
    assert.ok(!text.includes(secret));
  }
});

test('ambiguous or empty selections must never silently grant access to everyone', async (t) => {
  const base = openBase(t);
  const [a, b] = await addResidents(base.ctx, 2);
  const resident_ids = [a, b];
  const issue = (scope) => base.admin('POST', '/api/keys', { label: '限制', scope });
  for (const scope of [
    { type: 'all', resident_ids }, { type: 'life', resident_id: a, resident_ids }, { type: 'life', resident_id: ' ' },
    { type: 'life_web', resident_ids: [] }, { type: 'life', resident_ids: [a, a] }, { type: 'life', resident_ids: [a, 'missing'] },
    { type: 'life', resident_ids: [a, 'copy_unsafe'] }, { type: 'life', resident_ids: [null] },
  ]) assert.ok((await issue(scope)).status >= 400);
  assert.equal((await base.must('GET', '/api/keys')).keys.length, 0);
  await base.must('POST', '/api/life', { residents: resident_ids, enabled: true, grant: 3 });
  const one = connection(base, await base.key({ type: 'life', resident_id: a }), 'one');
  assert.equal((await one.next({ resident_ids })).body.error.code, 'life_scope');
  const any = connection(base, await base.key({ type: 'life' }), 'any');
  assert.equal((await successful(any.next({ resident_ids: [b] }))).resident_id, b);
  assert.ok((await any.next({ resident_ids: [] })).status >= 400);
});
