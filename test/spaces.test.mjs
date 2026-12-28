// An admin can use different research spaces in parallel tabs. Each AI follows its own connection.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBase, ORIGIN } from './helpers.mjs';

function setup(t) {
  const base = openBase(t);
  const send = async (space, method, path, body, extra = {}) => {
    const headers = { origin: ORIGIN, 'x-aeon': '1', 'x-aeon-space': space, ...extra };
    const res = await base.handle(new Request(ORIGIN + '/api/' + path, { method, headers, body: JSON.stringify(body) }));
    return { status: res.status, data: res.status === 304 ? null : await res.json(), tag: res.headers.get('etag') };
  };
  const ok = async (...args) => {
    const { status, data } = await send(...args);
    assert.equal(status, 200, data?.error?.message);
    return data;
  };
  const add = async (name) => (await ok('daily', 'POST', 'spaces', { name })).space.id;
  return { base, send, ok, add };
}

const daily = { id: 'daily', name: '紀元一 · 日常生活', archived: false, created_at: '2026-12-28T00:00:00.000Z' };

test('genesis remains the unnumbered home and the first numbered research space keeps its own id', async (t) => {
  const { base, ok, send } = setup(t);
  const fresh = await ok('daily', 'GET', 'spaces');
  assert.deepEqual(fresh.spaces.map(({ name }) => name), ['創世紀']);
  assert.equal((await send('daily', 'POST', 'spaces', { name: '創世紀' })).status, 422);
  const trade = { ...daily, id: 'legacy', name: '紀元一 · 港口貿易' };
  await base.store.createSpace(daily, trade);
  const found = await ok('legacy', 'GET', 'spaces');
  assert.equal(found.current, 'legacy');
  assert.deepEqual(found.spaces.map(({ id, name }) => [id, name]), [['daily', '創世紀'], ['legacy', trade.name]]);
  await ok('legacy', 'PATCH', 'spaces/legacy', { name: '另有研究' });
  assert.equal((await ok('daily', 'GET', 'spaces')).spaces[1].name, '另有研究');
});

test('the existing data stays together in the second space, daily starts empty, no step can use the wrong person', async (t) => {
  const { base, ok, send } = setup(t);
  const { resident } = await ok('daily', 'POST', 'residents', { name: 'A' });
  const { task } = await ok('daily', 'POST', 'tasks', { resident_id: resident.id, title: 'Visit', brief: 'where?' });
  const key = await base.key();
  await base.store.createSpace(daily, { ...daily, id: 'legacy', name: '紀元二' });
  assert.deepEqual((await ok('daily', 'GET', 'spaces')).spaces.map((s) => s.id), ['daily', 'legacy']);
  const first = await send('legacy', 'GET', 'residents');
  assert.equal(first.data.residents[0].id, resident.id);
  const next = await send('daily', 'GET', 'residents', undefined, { 'if-none-match': first.tag });
  assert.deepEqual(next.data.residents, []);
  assert.equal((await ok('daily', 'GET', 'tasks')).tasks.length, 0);
  assert.equal((await send('daily', 'GET', 'tasks/' + task.id)).status, 404);
  assert.equal((await base.agent(key, 'next')).body.task.id, task.id);
  assert.equal((await send('legacy', 'POST', 'life', { residents: [resident.id], enabled: true, grant: 1 })).status, 422);
  assert.equal((await send('legacy', 'POST', 'keys', { label: 'life', scope: { type: 'life' } })).status, 422);
  assert.equal((await send('daily', 'POST', 'space-people', { kind: 'blank', count: 1 })).status, 422);
  await assert.rejects(base.store.createSpace(daily, { ...daily, id: 'legacy', name: '再搬一次' }));
});

test('a missing or archived space never falls back to daily, which cannot be archived or renamed', async (t) => {
  const { base, send, ok, add } = setup(t);
  const a = await add('market');
  const b = await add('tools');
  assert.equal((await send(b, 'PATCH', 'spaces/' + b, { name: 'market' })).status, 422);
  assert.equal((await send('daily', 'PATCH', 'spaces/daily', { archived: true })).status, 422);
  assert.equal((await send(a, 'PATCH', 'spaces/daily', { name: 'B' })).status, 422);
  const key = (await ok(a, 'POST', 'keys', { label: 'buyer' })).secret;
  const { resident } = await ok(a, 'POST', 'residents', { name: 'Alice' });
  assert.equal((await send(b, 'GET', 'residents/' + resident.id)).status, 404);
  await ok(b, 'POST', 'tasks', { title: 'measure', brief: 'how long?' });
  assert.equal((await base.agent(key, 'next')).body.task, null);
  await ok(a, 'PATCH', 'spaces/' + a, { archived: true });
  for (const id of [a, 'unknown', '']) {
    assert.equal((await send(id, 'POST', 'residents', { name: 'wrong' })).data.error.code, 'space_unavailable');
  }
  assert.equal((await ok(a, 'GET', 'spaces')).spaces.find((s) => s.id === a).archived, true);
  assert.notEqual((await base.agent(key, 'next')).status, 200);
  await ok(b, 'PATCH', 'spaces/' + a, { archived: false, name: 'new' });
  assert.equal((await ok(a, 'GET', 'home')).residents.total, 1);
  assert.equal((await ok('daily', 'GET', 'home')).residents.total, 0);
  assert.equal((await base.agent(key, 'next')).status, 200);
});

test('a one-time code routes its holder to exactly one task queue, even after changing the current page', async (t) => {
  const { base, ok, add } = setup(t);
  const id = await add('interviews');
  const { code } = await ok(id, 'POST', 'keys', { label: 'report' });
  const { task } = await ok(id, 'POST', 'tasks', { title: 'A', brief: 'say hello' });
  await ok('daily', 'POST', 'tasks', { title: 'B', brief: 'bye' });
  const { body } = await base.agent('', 'connect', { code });
  assert.ok(body.key);
  assert.equal((await base.agent(body.key, 'next')).body.task.id, task.id);
  assert.notEqual((await base.agent('', 'connect', { code })).status, 200);
});

test('a downloaded research design can be previewed and applied only in the intended space', async (t) => {
  const { ok, add, send } = setup(t);
  const space = await add('one');
  const other = await add('two');
  const task = { title: 'Discuss', brief: 'Sort the priorities.' };
  for (const id of [space, other]) await ok(id, 'POST', 'space-people', { kind: 'blank', count: 1 });
  const { eras } = await ok(space, 'GET', 'eras');
  const design = { worlds: [{ name: 'Study', template: 'harbor', groups: [{ era: eras[0].name }] }], tasks: [task] };
  const draft = await ok(space, 'POST', 'designs/preview', design);
  assert.equal(draft.worlds[0].people[0].era, eras[0].name);
  const saved = await ok(space, 'POST', 'designs/import', { design, preview: draft.preview, publish_tasks: true });
  const created = await ok(space, 'GET', 'worlds/' + saved.worlds[0].world_id);
  assert.equal(created.people[0].era, eras[0].name);
  const tasks = { tasks: [task] };
  const { preview } = await ok(space, 'POST', 'designs/preview', tasks);
  assert.equal((await send(other, 'POST', 'designs/import', { design: tasks, preview, publish_tasks: true })).status, 422);
  assert.equal((await ok(other, 'GET', 'tasks')).tasks.length, 0);
});
