import assert from 'node:assert/strict';
import { test } from 'node:test';
import fixture from './fixtures/handoff.json' with { type: 'json' };
import { handoffTrace } from './handoff-trace.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { connection, firstMorning, identify, successful } from './life-helpers.mjs';

test('all fourteen revamp handoff observations and branch memberships match the external fixture', async () => {
  const actual = await handoffTrace();
  assert.deepEqual(actual.results, fixture.steps.map((entry) => entry.expect));
  assert.deepEqual(actual.final, fixture.final);
});

test('changing the reported model in a resumed visit fences the earlier process and preserves the shared limit', async (t) => {
  const { base, id, detail } = await firstMorning(t);
  const secret = await base.key({ type: 'life', resident_id: id });
  const first = connection(base, secret, 'Same client', { request_id: 'journey', max_steps: 2 });
  const packet = await successful(first.next());
  const next = await successful(first.next({ model: 'second', max_steps: 100 }));
  assert.equal(next.generation, packet.generation + 1);
  assert.equal(next.session_remaining, 2);
  assert.equal((await first.prepare(packet, 'old', 'library')).body.error.code, 'life_stale');
  await first.read(next, 'new', 'radio');
  assert.equal((await detail()).life.last.model, 'second');
});

test('a limited life key cannot reset its allowance with a fresh request, and never counts replays twice', async (t) => {
  const { base, id, detail } = await firstMorning(t);
  const { secret } = await base.must('POST', '/api/keys', { label: 'one visit', scope: { type: 'life', resident_id: id }, step_limit: 1 });
  const a = connection(base, secret, 'brief');
  const check = () => successful(base.agent(secret, 'status'));
  const beginning = await check();
  assert.equal(beginning.life.key_remaining, 1);
  assert.equal(beginning.life.ready, 1);
  assert.equal(beginning.life.held.length, 0);
  assert.equal((await detail()).life.generation, 0);
  const packet = await successful(a.next());
  assert.equal(packet.session_remaining, 1);
  const p = await successful(a.prepare(packet, 'look', 'roster'));
  const reserved = (await check()).life;
  assert.equal(reserved.key_remaining, 0);
  assert.equal(reserved.held[0].pending, true);
  assert.equal(reserved.held[0].request_id, 'brief');
  assert.doesNotMatch(JSON.stringify(reserved), /志工|roster|memory_version/);
  const receipt = await successful(a.commit(p));
  const held = (await check()).life.held[0];
  assert.deepEqual(identify(held), identify(receipt));
  assert.equal((await successful(a.next())).status, 'budget_end');
  assert.equal((await successful(a.commit(p))).replayed, true);
  await successful(a.yieldLife(held));
  assert.match((await check()).next_steps, /made all the choices it may/);
  assert.equal((await successful(a.next({ request_id: 'another', max_steps: 200 }))).status, 'budget_end');
  const { keys: [key] } = await base.must('GET', '/api/keys');
  assert.deepEqual([key.step_limit, key.steps_used, key.life_recent[0].title], [1, 1, '志工排班表']);
  assert.equal((await detail()).life.remaining, 19);
});

test('when the resident is not free, the AI hears what the person can do about it', async (t) => {
  const { key, configure } = await firstMorning(t, { steps: 2 });
  const [a, b] = [await key('here'), await key('waiting')];
  const answers = async (status, words) => {
    const heard = await successful(b.next());
    assert.equal(heard.status, status);
    assert.match(heard.next_steps, words);
    assert.match(heard.next_steps, /Stop and tell the person/);
  };
  const nap = await successful(a.prepare(await successful(a.next()), 'nap', undefined, { kind: 'rest', minutes: 30, reason: '坐一會兒。' }));
  await answers('busy', /Another AI is with them/);
  assert.equal((await successful(a.commit(nap))).released, true);
  await answers('resting', /活動設定 \(現在叫醒他\)/);
  await configure({ wake: true });
  const saved = await a.read(await successful(a.next()), 'look', 'library');
  assert.match((await successful(a.yieldLife(saved))).next_steps, /Stop here and tell the person\.$/);
  await answers('budget_end', /活動設定 \(再給幾步\)/);
  await configure({ enabled: false });
  await answers('closed', /活動設定 \(可以活動\)/);
});

test('the steps of a connection are counted over all its visits, also those side by side', async (t) => {
  const base = openBase(t);
  const residents = await addResidents(base.ctx, 2);
  await base.must('POST', '/api/life', { residents, enabled: true, grant: 5 });
  const { secret } = await base.must('POST', '/api/keys', { label: 'one step', scope: { type: 'life' }, step_limit: 1 });
  const [one, two] = residents.map((resident_id) => connection(base, secret, resident_id, { resident_id }));
  const [here, there] = [await successful(one.next()), await successful(two.next())];
  await one.read(here, 'look', 'radio');
  assert.equal((await two.prepare(there, 'look', 'radio')).body.error?.code, 'budget_end');
  const { keys: [key] } = await base.must('GET', '/api/keys');
  assert.deepEqual([key.step_limit, key.steps_used], [1, 1]);
});

test('an AI goes on only from where the resident is now, one step at a time and while it is its turn', async (t) => {
  const { base, key, detail } = await firstMorning(t);
  const a = await key('A');
  const refused = async (call) => (await call).body.error?.code;
  const start = await successful(a.next());
  const first = await successful(a.prepare(start, 'one', 'radio'));
  assert.equal(await refused(a.prepare(first, 'two', 'library')), 'life_pending', 'what was begun has to come back first');
  const saved = await successful(a.commit(first));
  assert.equal(await refused(a.prepare(start, 'again', 'library')), 'life_stale', 'it has not read what happened since');
  base.clock.minutes(20);
  assert.equal(await refused(a.prepare(saved, 'late', 'library')), 'life_stale', 'its time is over, although nobody else came');
  const { life, actions } = await detail();
  assert.deepEqual([life.remaining, life.completed, actions.map((row) => row.action_id)], [19, 1, ['one']], 'one step was paid for, and it is the one that was done');
  assert.equal((await successful(a.next())).revision, saved.revision, 'asking anew it can go on');
});

test('a visit ends with its connection, so nobody waits for an AI that cannot come back', async (t) => {
  const { base, id, key } = await firstMorning(t);
  const { secret } = await base.must('POST', '/api/keys', { label: 'one day', scope: { type: 'life', resident_id: id }, days: 1 });
  const other = await key('B');
  base.clock.minutes(24 * 60 - 5);
  await successful(connection(base, secret, 'A').next());
  assert.equal((await successful(other.next())).status, 'busy');
  base.clock.minutes(5);
  assert.equal((await successful(other.next())).status, 'ok');
});

test('a competing identical commit between action and owner reads returns the original receipt', async (t) => {
  const { base, key, detail } = await firstMorning(t);
  const person = await key('interleave');
  const p = await successful(person.prepare(await successful(person.next()), 'together', 'radio'));
  const original = base.store.get;
  let other;
  base.store.get = async (table, where) => {
    const row = await original(table, where);
    if (table === 'life_actions' && where.action_id === 'together') {
      base.store.get = original;
      other = await successful(person.commit(p));
    }
    return row;
  };
  const answer = await successful(person.commit(p));
  assert.deepEqual(answer, { ...other, replayed: true });
  assert.equal((await detail()).life.completed, 1);
});

test('no worlds or assignments: an empty personality, one paid choice, two independent connections', async (t) => {
  const { base, key, detail } = await firstMorning(t, { steps: 2 });
  const legacy = await base.key();
  assert.equal((await base.agent(legacy, 'next')).body.task, null);
  assert.equal((await base.agent(legacy, 'life_next')).status, 403);
  const a = await key('A');
  const b = await key('B');
  const start = await successful(a.next());
  assert.deepEqual([start.you.persona, start.preferences, start.revision, start.remaining], ['', [], 0, 2]);
  assert.ok(start.notices.length >= 3);
  assert.doesNotMatch(JSON.stringify(start), /平日可投入|志工只在週末|expect|fingerprint/);
  assert.equal((await successful(a.next())).generation, 1);
  assert.equal((await successful(b.next())).status, 'busy');
  const p = await successful(a.prepare(start, 'read1', 'roster'));
  assert.match(p.material.text, /週末/);
  assert.deepEqual([p.revision, p.remaining], [1, 1]);
  const result = { open_question: '平日能否先寄放？' };
  const receipt = await successful(a.commit(p, result));
  assert.deepEqual([receipt.revision, receipt.remaining, receipt.replayed], [2, 1, false]);
  assert.equal((await successful(a.commit(p, result))).replayed, true);
  assert.equal((await a.commit(p, { open_question: '改寫？' })).body.error.code, 'life_conflict');
  base.clock.minutes(21);
  const again = await successful(b.next());
  assert.deepEqual([again.generation, again.revision, again.remaining, again.run_id], [2, 2, 1, start.run_id]);
  assert.equal(again.open_question, result.open_question);
  assert.equal(again.evidence[0].source, 'district-v1/roster');
  assert.match(again.evidence[0].observed, /週末/);
  assert.ok(again.next_options.includes('dropbox'));
  assert.equal((await a.prepare(receipt, 'late', 'radio')).body.error.code, 'life_stale');
  // Somebody else holds the resident now: the receipt comes again, but nothing about what follows.
  const { next_steps: alone, ...replay } = await successful(a.commit(p, result));
  const { next, next_steps: onward, ...saved } = receipt;
  assert.deepEqual(replay, { ...saved, replayed: true });
  const final = await b.read(again, 'read2', 'dropbox', { open_question: '' });
  assert.deepEqual([final.revision, final.remaining], [4, 0]);
  assert.equal((await b.prepare(final, 'extra', 'library')).body.error.code, 'budget_end');
  const { life, actions } = await detail();
  assert.deepEqual(actions.map((row) => row.action_id), ['read2', 'read1']);
  assert.deepEqual([life.remaining, life.completed, life.open_question], [0, 2, '']);
  assert.equal(await base.store.count('tasks'), 0);
});

test('two connections racing for one resident, interruption with a reservation, same-key fencing', async (t) => {
  const { base, key, detail } = await firstMorning(t, { steps: 1 });
  const clients = [await key('A'), await key('B')];
  const race = await Promise.all(clients.map((client) => successful(client.next())));
  const index = race.findIndex((p) => p.status === 'ok');
  assert.deepEqual(race.map((p) => p.status).sort(), ['busy', 'ok']);
  const a = clients[index];
  const prepare = () => successful(a.prepare(race[index], 'one', 'radio'));
  const [p, duplicate] = await Promise.all([prepare(), prepare()]);
  assert.equal(duplicate.revision, p.revision);
  assert.equal((await detail()).life.completed, 0);
  base.clock.minutes(20);
  const resumed = await successful(a.next({ request_id: 'fresh' }));
  assert.deepEqual([resumed.remaining, resumed.pending.action_id, resumed.evidence], [0, 'one', []]);
  assert.equal((await a.commit(p)).body.error.code, 'life_stale');
  const retry = await successful(a.call('prepare', { ...identify(resumed), action_id: 'one', resume: true }));
  const results = await Promise.all([a.commit(retry), a.commit(retry)]);
  assert.deepEqual(results.map((r) => r.body.replayed).sort(), [false, true]);
  const { life, actions } = await detail();
  assert.deepEqual([life.remaining, life.completed, actions.length, actions[0].attempts], [0, 1, 1, 2]);
});

test('pause, change of profile, key revocation, limits and retirement fence live writers', async (t) => {
  const { base, id, key, configure, detail } = await firstMorning(t);
  const a = await key('A');
  const first = await successful(a.next());
  await base.must('POST', '/api/aeon/pause', {});
  assert.equal((await a.prepare(first, 'no', 'route')).status, 423);
  await base.must('POST', '/api/aeon/resume', {});
  assert.equal((await a.prepare(first, 'no', 'route')).body.error.code, 'life_stale');
  const second = await successful(a.next());
  await base.must('PATCH', `/api/residents/${id}`, { core: { role: '觀察者' } });
  assert.equal((await a.prepare(second, 'no2', 'route')).status, 409);
  const third = await successful(a.next());
  assert.equal(third.you.core.role, '觀察者');
  await configure({ enabled: false });
  assert.equal((await a.prepare(third, 'no3', 'route')).status, 409);
  await configure({ enabled: true });
  const fourth = await successful(a.next());
  const { keys } = await base.must('GET', '/api/keys');
  await base.must('POST', `/api/keys/${keys[0].id}/revoke`, {});
  assert.equal((await a.prepare(fourth, 'no4', 'route')).status, 401);
  const b = await key('B', 'life', { max_steps: 1 });
  const last = await b.read(await successful(b.next()), 'one', 'library');
  assert.equal((await b.prepare(last, 'no5', 'route')).body.error.code, 'budget_end');
  await successful(b.yieldLife(last));
  assert.equal((await successful(b.next({ max_steps: 100 }))).status, 'budget_end');
  const more = await successful(b.next({ request_id: 'new' }));
  assert.equal(more.remaining, 19);
  await base.must('POST', `/api/residents/${id}/retire`, {});
  assert.notEqual((await b.prepare(more, 'no6', 'route')).status, 200);
  assert.equal((await detail()).life.completed, 1);
});

test('the receipt of a step brings what the next one needs, until no steps are left', async (t) => {
  const { base, id, configure } = await firstMorning(t, { steps: 2 });
  const visit = async (label, limits = {}, options = {}) => {
    const { secret } = await base.must('POST', '/api/keys', { label, scope: { type: 'life', resident_id: id }, ...limits });
    return connection(base, secret, label, options);
  };
  const a = await visit('resident');
  const first = await a.read(await successful(a.next()), 'one', 'radio', { open_question: '誰來修？' });
  assert.equal(first.next.open_question, '誰來修？');
  const { next_steps: todo, ...again } = await successful(a.next());
  assert.deepEqual(first.next, again, 'the same as asking again');
  assert.equal(first.next_steps, `Saved. "next" holds what life_next would answer now. ${todo}`, 'what to do is said once');

  // The resident, the visit and the connection each have a limit of their own.
  const last = async (person, packet, action, told = /No steps are left.*life_yield/) => {
    const receipt = await person.read(packet, action, 'library');
    assert.equal(receipt.next, undefined, action);
    assert.match(receipt.next_steps, told);
    await successful(person.yieldLife(receipt));
  };
  await last(a, first.next, 'resident-is-done');
  await configure({ grant: 20 });
  const b = await visit('visit', {}, { max_steps: 1 });
  await last(b, await successful(b.next()), 'visit-is-done');
  const c = await visit('connection', { step_limit: 1 });
  await last(c, await successful(c.next()), 'connection-is-done', /life_yield.*再建立一條/);
});

test('a step may say which visit it belongs to, and one from another visit is refused', async (t) => {
  const { key } = await firstMorning(t);
  const a = await key('visit-1');
  const packet = await successful(a.next());
  const elsewhere = { request_id: 'visit-2' };
  const here = { request_id: 'visit-1' };
  assert.equal((await a.prepare(packet, 'one', 'radio', elsewhere)).body.error.code, 'life_stale');
  const p = await successful(a.prepare(packet, 'one', 'radio', here));
  assert.equal((await successful(a.prepare(packet, 'one', 'radio'))).attempts, p.attempts, 'the same step with and without it');
  assert.equal((await a.commit(p, {}, elsewhere)).body.error.code, 'life_stale');
  const receipt = await successful(a.commit(p, {}, here));
  assert.equal((await successful(a.commit(p))).replayed, true);
  assert.equal((await a.call('yield', { ...identify(receipt), ...elsewhere })).body.error.code, 'life_stale');
  await successful(a.call('yield', { ...identify(receipt), ...here }));
});
