// The first page: what it is told, for nobody, a few and many residents.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase, runningWorld } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

const home = (base) => base.must('GET', '/api/home');

test('an AEON nobody has used says so, and trying the samples does not count as a beginning', async (context) => {
  const base = openBase(context);
  const empty = await home(base);
  assert.deepEqual([empty.begun, empty.connected, empty.residents], [false, false, { total: 0, by_status: {}, board: { ordinary: false, demo: false }, latest: [] }]);
  assert.deepEqual(empty.attention, { items: [], total: 0 });
  await base.must('POST', '/api/aeon/seed-demo', {});
  const { begun, residents, attention } = await home(base);
  assert.deepEqual([begun, residents.total, residents.by_status], [false, 6, { closed: 6 }]);
  assert.ok(attention.items.length > 0);
});

test('a first choice, a world that started and a piece of work that came back each count as the beginning', async (context) => {
  const chosen = await firstMorning(context);
  assert.equal((await home(chosen.base)).begun, false);
  const a = await chosen.key('alive');
  await a.read(await successful(a.next()), 'morning', 'roster');
  const after = await home(chosen.base);
  assert.deepEqual([after.begun, after.connected], [true, true]);
  assert.equal(after.residents.latest[0].last.outcome, 'ok');

  const started = openBase(context);
  await runningWorld(started, 2, { template: 'harbor' });
  assert.equal((await home(started)).begun, true);

  const worked = openBase(context);
  const { task } = await worked.must('POST', '/api/tasks', { title: '整理', brief: '整理規則。' });
  assert.equal((await home(worked)).begun, false);
  await worked.must('POST', `/api/tasks/${task.id}/paste`, { text: '{"summary":"整理好了。","content":"完整說明。"}' });
  assert.equal((await home(worked)).begun, true);
});

test('of many residents only the ones who did something last are described, and somebody new counts as news', async (context) => {
  const base = openBase(context);
  const ids = await addResidents(base.ctx, 24);
  base.clock.minutes(10);
  await base.must('POST', '/api/life', { residents: ids.slice(0, 20), enabled: true, grant: 3 });
  const visitor = connection(base, await base.key({ type: 'life', resident_id: ids[4] }), 'tool', { resident_id: ids[4] });
  await successful(visitor.next());
  base.clock.minutes(10);
  const [late] = await addResidents(base.ctx, 1);
  const { residents, parallelism } = await home(base);
  assert.deepEqual([residents.total, residents.latest.length, residents.latest[0].resident_id], [25, 6, late]);
  assert.deepEqual(residents.by_status, { closed: 5, ready: 19, busy: 1 });
  assert.equal(parallelism, 200);
  assert.equal(JSON.stringify(residents).length < 6000, true);
});

test('what happened leaves out the steps of the residents, and looks through a long history only so far', async (context) => {
  const { base, key } = await firstMorning(context);
  const a = await key('alive');
  await a.read(await successful(a.next()), 'morning', 'roster');
  const { recent } = await home(base);
  assert.ok(recent.length > 0);
  assert.deepEqual(recent.filter(({ kind }) => /^life_(taken|prepared|committed|yielded|rechecked)$/.test(kind)), []);
  assert.ok(recent.some(({ kind }) => kind === 'resident_created'));
  const listed = [];
  const list = base.store.list;
  base.ctx.store.list = (table, options) => { if (table === 'events') listed.push(options); return list(table, options); };
  await home(base);
  base.ctx.store.list = list;
  assert.ok(listed.some(({ where }) => where?.rowid?.gt !== undefined && where.kind.nin.includes('life_committed')));
});

test('the lab lists the latest comparisons of everybody, with what each group was given to remember', async (context) => {
  const { base, id } = await firstMorning(context, { resident: { name: '春美', auto_approve: true } });
  assert.deepEqual((await base.must('GET', '/api/lab')).comparisons, []);
  await base.must('POST', `/api/residents/${id}/memory/add`, { text: '先問價錢再下單。', kind: 'skill', importance: 6 });
  const { snapshot } = await base.must('POST', `/api/residents/${id}/snapshots`, {});
  const plan = await base.must('POST', `/api/residents/${id}/comparisons`, { snapshot_id: snapshot.id, seed: 5, config: { max_steps: 2 } });
  const { comparisons: [found, ...others] } = await base.must('GET', '/api/lab');
  assert.deepEqual([found.id, found.resident_id, found.name, others.length], [plan.comparison_id, id, '春美', 0]);
  assert.deepEqual(found.groups.map(({ condition, memories, status, is_done: done }) => [condition, memories, status, done]),
    [['full', 1, 'draft', false], ['no_preferences', 1, 'draft', false], ['baseline', 0, 'draft', false]]);
  assert.deepEqual(new Set(found.groups.map(({ world_id: world }) => world)), new Set(plan.worlds.map(({ world_id: world }) => world)));
});

test('samples that were cleared away leave nothing behind among the news', async (context) => {
  const base = openBase(context);
  const [own] = await addResidents(base.ctx, 1);
  await base.must('POST', '/api/aeon/seed-demo', {});
  assert.ok((await home(base)).recent.length > 3);
  await base.must('POST', '/api/aeon/clear-demo', {});
  const { recent } = await home(base);
  assert.deepEqual(recent.map(({ kind }) => kind), ['demo_cleared', 'demo_seeded', 'resident_created']);
  assert.equal(recent.at(-1).data.resident_id, own);
});

test('the way to the board is there for everybody who takes part, not only for the ones shown', async (context) => {
  const base = openBase(context);
  const ids = await addResidents(base.ctx, 10);
  await base.must('POST', '/api/life', { residents: [ids[0]], enabled: true, social: true, grant: 2 });
  const { residents } = await home(base);
  assert.equal(residents.latest.some(({ resident_id: id }) => id === ids[0]), false);
  assert.deepEqual(residents.board, { ordinary: true, demo: false });
});

test('a comparison that has not started asks for one decision, not for one per group', async (context) => {
  const { base, id } = await firstMorning(context, { resident: { name: '春美' } });
  const { snapshot } = await base.must('POST', `/api/residents/${id}/snapshots`, {});
  const { worlds } = await base.must('POST', `/api/residents/${id}/comparisons`, { snapshot_id: snapshot.id, seed: 5, config: { max_steps: 2 } });
  const waiting = async () => (await home(base)).attention;
  assert.deepEqual(await waiting(), { total: 1, items: [{ kind: 'comparison_draft', severity: 'info', target_type: 'resident', target_id: id, text: '春美的比較有 3 組還沒開始。' }] });
  assert.equal((await base.must('GET', '/api/overview')).needs_you, 1);
  await base.must('POST', `/api/worlds/${worlds[0].world_id}/start`, {});
  assert.deepEqual((await waiting()).items.map(({ text }) => text), ['春美的比較有 2 組還沒開始。']);
});
