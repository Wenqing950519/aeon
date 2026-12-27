import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openCopies } from '../scripts/copies.mjs';
import { makeCopy, restoreCopy } from '../src/core/copies.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { pauseAeon, resumeAeon } from '../src/core/aeon.mjs';
import { createExploration, controlExploration, dispatchWindow, listExplorations, renewExploration, sessionFor, settleExplorations } from '../src/core/exploration.mjs';
import { appendResidents } from '../src/core/residents.mjs';
import { transact } from '../src/core/tx.mjs';
import { connect, revokeKey } from '../src/core/keys.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { connection, identify, successful } from './life-helpers.mjs';

async function morning(t, count = 1, extra = {}) {
  const base = openBase(t);
  const { ctx, clock } = base;
  const profiles = Array.from({ length: count }, (_, index) => ({ name: '居民' + (index + 1) }));
  const { members } = await transact(ctx, (tx) => appendResidents(tx, { profiles }));
  const resident_ids = members.map(({ id }) => id);
  const options = { resident_ids, grant: 2, minutes: 240, ...extra };
  const { session, code } = await createExploration(ctx, options);
  const { id } = session;
  const { key } = await connect(ctx, { code });
  const visit = (client) => connection(base, key, client);
  return { ...base, clock, options, id, session, visit, get: () => sessionFor(ctx, id), check: () => base.agent(key, 'status') };
}

test('waiting, two first claims, a changed model and the last shared reservation all have one clock', async (t) => {
  const { clock, visit, get, options, check } = await morning(t, 3, { parallelism: 2, step_limit: 1 });
  await successful(check());
  const a = visit('one'), b = visit('two');
  await a.next({ resident_id: 'other' });
  clock.minutes(15);
  assert.equal((await get()).started_at, null);
  const [one, two] = await Promise.all([a.next(), b.next()].map(successful));
  assert.notEqual(one.resident_id, two.resident_id);
  assert.equal((await successful(visit('three').next())).status, 'busy');
  const start = await get();
  assert.equal(start.remaining_seconds, 14400);
  assert.equal(start.participant_count, 2);
  clock.minutes(120);
  const p = await successful(a.next({ model: 'again', resident_id: options.resident_ids[0] }));
  const q = await successful(b.next({ resident_id: options.resident_ids[1] }));
  assert.equal((await get()).remaining_seconds, 7200);
  const results = await Promise.all([a.prepare(p, 'a', 'roster'), b.prepare(q, 'b', 'roster')]);
  assert.equal(results.filter(({ status }) => status === 200).length, 1);
  const winner = results.find(({ status }) => status === 200).body;
  const done = await successful(a.commit(winner));
  assert.ok(!done.next);
  assert.equal((await get()).steps_used, 1);
  assert.equal((await get()).reason, 'budget_end');
});

test('wrap blocks new work and tools, permits saving only until the exact deadline', async (t) => {
  const { clock, visit, get } = await morning(t, 2, { parallelism: 2 });
  const a = visit('a'), b = visit('b');
  await successful(a.next());
  clock.minutes(230);
  clock.now -= 1000;
  const one = await successful(a.next());
  const two = await successful(b.next());
  const p = await successful(a.prepare(one, 'p', 'roster'));
  const q = await successful(b.prepare(two, 'q', 'roster'));
  clock.now += 1000;
  assert.equal((await get()).status, 'wrapping');
  assert.equal((await successful(a.next())).status, 'wrapping');
  assert.equal((await a.call('prepare', { ...identify(p), action_id: 'p', resume: true })).body.error.code, 'exploration_wrapping');
  assert.ok(!(await successful(a.commit(p))).next);
  clock.minutes(10);
  assert.equal((await b.commit(q)).body.error.code, 'key_expired');
  assert.equal((await get()).reason, 'deadline');
  assert.equal((await get()).status, 'ended');
});

test('one-time steps never enable a permanent connection, and a later visit rechecks a pending step without a second charge', async (t) => {
  const { ctx, options, store, visit, id, get, agent } = await morning(t);
  const a = visit('a');
  const p = await successful(a.prepare(await successful(a.next()), 'p', 'roster'));
  await controlExploration(ctx, id, 'stop');
  assert.equal((await get()).reason, 'stopped');
  const life = await store.get('lives', { resident_id: p.resident_id });
  assert.equal(life.pending_id, 'p');
  assert.equal(life.owner, null);
  assert.equal(life.remaining, 0);
  assert.equal(life.enabled, false);
  const next = await createExploration(ctx, options);
  const { key } = await connect(ctx, { code: next.code });
  const b = connection({ agent }, key, 'b');
  const continued = await successful(b.next());
  const step = await successful(b.call('prepare', { ...identify(continued), action_id: 'p', resume: true }));
  await successful(b.commit(step));
  assert.equal((await sessionFor(ctx, next.session.id)).steps_used, 0);
  assert.equal((await store.get('life_actions', { action_id: 'p' })).decision.origin.exploration, id);
});

test('pause, renewal, early wrap and a later scheduled settlement keep the original clock and settle just once', async (t) => {
  const { ctx, visit, clock, id, get } = await morning(t);
  await successful(visit('a').next());
  await pauseAeon(ctx, {});
  clock.minutes(18);
  assert.equal((await get()).paused, true);
  await resumeAeon(ctx);
  const renewed = await renewExploration(ctx, id);
  assert.equal(renewed.session.remaining_seconds, 222 * 60);
  await controlExploration(ctx, id, 'wrap');
  assert.equal((await get()).remaining_seconds, 600);
  clock.minutes(11);
  await settleExplorations(ctx);
  const ended = await get();
  assert.equal(ended.reason, 'early_wrap');
  assert.equal(Date.parse(ended.settled_at) - Date.parse(ended.ended_at), 60000);
  clock.minutes(10);
  await settleExplorations(ctx);
  assert.equal((await listExplorations(ctx)).sessions[0].settled_at, ended.settled_at);
});

test('revocation ends a session with no claims, without starting the clock', async (t) => {
  const { ctx, get, id } = await morning(t);
  await revokeKey(ctx, id);
  assert.equal((await get()).reason, 'revoked');
  assert.equal((await get()).started_at, null);
});

test('web permits are shared, idempotent, and exhausted attempts leave private and shared steps intact', async (t) => {
  const { ctx, must, options, get, visit } = await morning(t, 2, { web_limit: 1, parallelism: 2 });
  const source = 'https://example.org/';
  await must('POST', '/api/life', { residents: options.resident_ids, web_sources: [source] });
  const a = visit('first');
  const b = visit('second');
  const p = await successful(a.next({ capabilities: ['web'] }));
  const q = await successful(b.next({ capabilities: ['web'] }));
  const read = (packet) => a.prepare(packet, 'web', source, { kind: 'web' });
  const results = await Promise.all([read(p), read(q)]);
  const winner = results.findIndex(({ status }) => status === 200);
  assert.equal(results[1 - winner].body.error.code, 'web_limit');
  const again = await successful(read([p, q][winner]));
  assert.equal(again.attempts, 1);
  assert.equal((await get()).steps_used, 1);
  assert.equal((await get()).web_used, 1);
  const saved = await successful(a.commit(again, { outcome: 'unavailable' }));
  assert.deepEqual(saved.next.capabilities, ['offline']);
  const restored = openBase(t);
  await restored.must('POST', '/api/aeon/import', { backup: await must('GET', '/api/aeon/export') });
  assert.equal((await sessionFor(restored.ctx, (await get()).id)).reason, 'revoked');
  assert.equal((await listExplorations(ctx)).sessions.length, 1);
});

test('restoring a local copy can never rewind a timed grant or its clock', async (t) => {
  const folder = mkdtempDisposableSync(join(tmpdir(), 'aeon-explore-'));
  t.after(() => folder.remove());
  const base = openBase(t, openSqliteStore(':memory:'));
  const { ctx } = base;
  ctx.copies = openCopies(folder.path, ctx.now);
  const issued = await createExploration(ctx, { resident_ids: await addResidents(ctx, 1), grant: 5, minutes: 30 });
  const { key } = await connect(ctx, { code: issued.code });
  const { copies } = await makeCopy(ctx);
  const a = connection(base, key, 'clock');
  await successful(a.next());
  await controlExploration(ctx, issued.session.id, 'stop');
  await restoreCopy(ctx, copies[0].name);
  assert.equal((await sessionFor(ctx, issued.session.id)).status, 'ended');
  assert.notEqual((await a.next()).status, 200);
});

test('200 blank residents share one bounded grant, and a scheduler still sees older open sessions beyond its first 100 keys', async (t) => {
  const { ctx, id, clock, visit, get, options } = await morning(t, 200, { minutes: 1 });
  const claim = await successful(visit('arrived').next());
  assert.equal(claim.status, 'ok');
  assert.equal((await get()).resident_ids.length, 200);
  for (let n = 0; n < 100; n++) {
    await createExploration(ctx, { minutes: 1, resident_ids: [options.resident_ids[n]], grant: 1 });
  }
  clock.minutes(2);
  const { sessions } = await settleExplorations(ctx);
  assert.deepEqual(sessions.map((session) => session.id), [id]);
  assert.equal((await get()).status, 'ended');
  assert.equal((await listExplorations(ctx)).sessions.length, 50);
  clock.minutes(31 * 1440);
  const expired = await settleExplorations(ctx);
  assert.equal(expired.sessions.length, 100);
  assert.ok(expired.sessions.every((session) => session.reason === 'never_started'));
});

test('public search needs an independent grant, a budget, and a tool declaration even with a life_web key', async (t) => {
  const base = await morning(t, 1, { web_limit: 2 });
  const { ctx, options, session, visit, agent } = base;
  assert.deepEqual([session.search, session.social, session.compute], [false, false, false]);
  const wants = { capabilities: ['web', 'search'] };
  const old = await successful(visit('old').next(wants));
  assert.deepEqual(old.capabilities, ['offline']);
  await controlExploration(ctx, session.id, 'stop');
  await assert.rejects(createExploration(ctx, { ...options, search: true, web_limit: 0 }), { code: 'invalid_input' });
  const issued = await createExploration(ctx, { ...options, search: true, social: true, compute: true });
  const access = await connect(ctx, { code: issued.code });
  const current = connection({ agent }, access.key, 'new');
  const packet = await successful(current.next(wants));
  assert.deepEqual(packet.capabilities, ['offline', 'search']);
  assert.deepEqual(packet.web_sources, []);
  assert.ok(packet.choices.includes('discover'));
  assert.ok(packet.discovery.tools.includes('search'));
  assert.ok(packet.discovery.tools.includes('open'));
  assert.ok(packet.discovery.tools.includes('compute'));
  const shown = await base.store.get('events', { kind: 'discovery_shown', author: issued.session.id });
  assert.deepEqual(shown.data.exposure.tools, packet.discovery.tools);
  assert.deepEqual((await successful(current.next())).capabilities, ['offline']);
  await controlExploration(ctx, issued.session.id, 'stop');
  await base.must('POST', '/api/life', { residents: options.resident_ids, enabled: true, grant: 1, web_sources: ['https://example.org/'] });
  const standard = await base.key({ type: 'life_web', resident_ids: options.resident_ids });
  assert.deepEqual((await successful(connection({ agent }, standard, 'standard').next(wants))).capabilities, ['offline', 'web']);
});

test('a dispatch may spend a reserved final permit only on its own clock and before wrap', async (t) => {
  const { ctx, visit, store, id, get, agent, options } = await morning(t, 1, { search: true, web_limit: 1, step_limit: 1, minutes: 5 });
  let requests = 0;
  ctx.fetcher = async () => {
    requests += 1;
    return Response.json({ query: { search: [] } });
  };
  const a = visit('reader');
  const packet = await successful(a.next({ capabilities: ['search'] }));
  await successful(a.prepare(packet, 'query', undefined, { kind: 'discover', tool: { action: 'search', query: '火山' } }));
  assert.equal(requests, 1);
  const life = await store.get('lives', { resident_id: packet.resident_id });
  const key = await store.get('keys', { id });
  const row = await store.get('life_actions', { action_id: 'query' });
  // Keep the real reservation, change only the claimed origin for the negative test.
  const dispatch = (origin) => transact(ctx, (tx) => dispatchWindow(tx, key, life, {
    ...row, decision: { ...row.decision, origin: { ...row.decision.origin, exploration: origin } },
  }));
  await assert.rejects(dispatch('other'), { code: 'life_scope' });
  const { deadline } = await dispatch(id);
  assert.equal(deadline, Date.parse((await get()).wrap_at));
  await controlExploration(ctx, id, 'wrap');
  await assert.rejects(dispatch(id), { code: 'exploration_wrapping' });
  await controlExploration(ctx, id, 'stop');
  const next = await createExploration(ctx, { ...options, search: false, web_limit: 0 });
  const access = await connect(ctx, { code: next.code });
  const other = connection({ agent }, access.key, 'another');
  const pending = await successful(other.next());
  assert.equal(pending.pending.can_resume, false);
  const done = await successful(other.commit({ ...pending, action_id: pending.pending.action_id }, { outcome: 'unknown' }));
  assert.equal(done.exploration.steps_used, 0);
  assert.equal(requests, 1);
});
