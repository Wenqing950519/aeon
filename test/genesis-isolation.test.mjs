// Real dashboard and agent requests against the same disposable SQLite or simulated D1 installation.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explorationBrief } from '../public/js/exploration-brief.mjs';
import { openBase, ORIGIN } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';
import { smallPage } from './small-page.mjs';

smallPage();
const { api } = await import('../public/js/api.mjs');
const draft = '私人草稿：何時能觀察北岸的螢火蟲？';

function installation(t) {
  const base = openBase(t);
  // The daily page supplies its own selection. Other tabs use their own explicit space header below.
  t.mock.method(globalThis, 'fetch', (path, options) => {
    assert.equal(options.headers['x-aeon-space'], 'daily');
    return base.handle(new Request(ORIGIN + path, { ...options, headers: { ...options.headers, origin: ORIGIN } }));
  });
  const tab = (space) => {
    const send = async (path, value) => {
      const method = value === undefined ? 'GET' : 'POST';
      const headers = { origin: ORIGIN, 'x-aeon': '1', 'x-aeon-space': space };
      const response = await base.handle(new Request(ORIGIN + '/api/' + path, { method, headers, body: JSON.stringify(value) }));
      return { status: response.status, body: await response.json() };
    };
    return { send, ok: (...args) => successful(send(...args)) };
  };
  const add = async (name) => tab((await api.post('/spaces', { name })).space.id);
  return { base, add };
}

async function wake(base, count) {
  const profiles = Array.from({ length: count }, (_, i) => ({ name: '朝露' + i, persona: '仔細觀察，耐心聆聽。' }));
  const { members } = await api.post('/eras/living/import', { version: 1, profiles });
  const resident_ids = members.map((person) => person.id);
  const { session, code } = await api.post('/explorations', { resident_ids, minutes: 240, grant: 2, step_limit: count * 2, web_limit: 3 });
  assert.ok(explorationBrief(session, code, ORIGIN).includes('4 小時'));
  const { key } = await successful(base.agent('', 'connect', { code }));
  const visit = connection(base, key, 'morning');
  const packet = await successful(visit.next({ resident_id: resident_ids[0] }));
  assert.equal(packet.resident_id, resident_ids[0]);
  const step = await successful(visit.prepare(packet, 'dawn', 'roster'));
  const saved = await successful(visit.commit(step, { web_question: draft }));
  assert.equal(saved.next.web_question, draft);
  const path = '/explorations/' + session.id;
  const { report } = await api.get(path);
  assert.equal(report.people.find((person) => person.id === packet.resident_id).web_question, draft);
  return { visit, packet: saved.next, step, path, resident_ids, sessionId: session.id };
}

test('a research assignment for an explicitly copied resident cannot read the private daily query', async (t) => {
  const { base, add } = installation(t);
  const { resident_ids } = await wake(base, 1);
  const { ok } = await add('副本研究');
  const { members } = await ok('space-people', { kind: 'copy', ids: resident_ids });
  const resident_id = members[0].id;
  await ok('tasks', { resident_id, title: '觀察', brief: '描述今天的天色。' });
  const { secret } = await ok('keys', { label: '觀察者' });
  const packet = await successful(base.agent(secret, 'next'));
  assert.equal(packet.you.resident_id, resident_id);
  assert.ok(!JSON.stringify(packet).includes(draft), 'assignment disclosed a private daily query');
  assert.ok(!JSON.stringify(await ok('aeon/export')).includes(draft));
});

async function study(base, add, marker) {
  const tab = await add('採購' + marker);
  const { ok } = tab;
  const profiles = Array.from({ length: 48 }, (_, i) => ({
    name: marker + i, persona: '仔細核算每件商品的成本。', training: [marker + '交貨紀錄' + i],
  }));
  const controlled = (await ok('eras/living/import', { version: 1, profiles })).members;
  const blank = (await ok('space-people', { kind: 'blank', count: 48 })).members;
  const residents = [...controlled, ...blank].map(({ id }) => id);
  assert.deepEqual([controlled.length, blank.length, new Set(residents).size], [48, 48, 96]);
  const { world } = await ok('worlds', { name: '採買' + marker, template: 'procurement', residents });
  await ok('worlds/' + world.id + '/start', {});
  const work = [];
  for (const { id } of [controlled[0], blank[0]]) {
    const { task } = await ok('tasks', { title: marker + '訪談', brief: marker + '請列出選購原因。', resident_id: id });
    work.push(task.id);
  }
  const { code } = await ok('keys', { label: '訪員' + marker, scope: { type: 'assignment' } });
  const { key } = await successful(base.agent('', 'connect', { code }));
  return { ...tab, key, marker, residents, world: world.id, work };
}

function absent(reply, ...privateTexts) {
  const data = JSON.stringify(reply);
  for (const text of privateTexts) assert.ok(text && !data.includes(text), 'unexpected material from another space');
}

async function complete(base, here, other) {
  const { key, marker, work } = here;
  const claimed = [];
  for (let i = 0; i < work.length; i++) {
    const packet = await successful(base.agent(key, 'next'));
    absent(packet, draft, other.marker);
    assert.equal(packet.brief, marker + '請列出選購原因。');
    const index = here.residents.indexOf(packet.you.resident_id);
    assert.ok(index === 0 || index === 48);
    assert.equal(packet.task.id, work[Number(index === 48)]);
    assert.deepEqual(packet.you.memory.items.map((item) => item.text), index ? [] : [marker + '交貨紀錄0']);
    const report = { summary: marker + '採購判斷', content: marker + '私有紀錄' + index };
    const saved = await successful(base.agent(key, 'report', { task_id: packet.task.id, report }));
    assert.equal(saved.done, true);
    claimed.push(packet.task.id);
  }
  assert.deepEqual(new Set(claimed), new Set(work));
  assert.equal((await successful(base.agent(key, 'next'))).task, null);
}

async function denyDaily(base, here, day) {
  const { send, key } = here;
  const { path, packet } = day;
  const person = packet.resident_id;
  const detail = path.slice(1);
  const denied = [
    [detail], [detail + '/renew', {}], [detail + '/stop', {}],
    ['explorations', { minutes: 240, resident_ids: [here.residents[0]], grant: 2 }],
    ['keys', { label: '陪同', scope: { type: 'life_web' } }],
  ];
  for (const args of denied) {
    const { body, status } = await send(...args);
    assert.deepEqual([status, body.error?.code], [422, 'daily_only']);
    absent(body, draft);
  }
  const status = await successful(base.agent(key, 'status'));
  assert.equal(status.exploration, undefined);
  assert.equal(status.life, undefined);
  const visitor = connection(base, key, 'study');
  for (const attempt of [
    () => visitor.next({ resident_id: person }),
    () => visitor.prepare(packet, 'probe', 'roster'),
    () => visitor.commit(day.step, { web_question: draft }),
    () => visitor.yieldLife(packet),
  ]) {
    const response = await attempt();
    assert.deepEqual([response.status, response.body.error?.code], [403, 'life_scope']);
    absent(response.body, draft);
  }
}

async function checkStudy(here, other, day) {
  const { send, ok, work, marker, residents } = here;
  const { kinds } = await ok('space-people');
  assert.equal(Object.keys(kinds).length, 96);
  for (const [i, id] of residents.entries()) assert.equal(kinds[id], i < 48 ? 'controlled' : 'blank');
  for (const path of ['residents/' + day.packet.resident_id + '/life', 'tasks/' + other.work[0], 'worlds/' + other.world]) {
    assert.equal((await send(path)).status, 404);
  }
  const activity = await ok('activity?group=tasks');
  assert.deepEqual(new Set(activity.entries.filter((entry) => entry.kind === 'assignment_reported').map((entry) => entry.data.task_id)), new Set(work));
  const backup = await ok('aeon/export');
  absent([backup, activity], draft, other.marker, day.packet.resident_id, day.sessionId);
  const { tables } = backup;
  assert.equal(tables.residents.length, 96);
  assert.deepEqual(new Set(tables.seats.map((seat) => seat.resident_id)), new Set(residents));
  assert.deepEqual(tables.worlds.map(({ id }) => id), [here.world]);
  assert.equal(tables.tasks.filter((task) => task.world_id === here.world).length, 96);
  assert.equal(tables.life_actions.length, 0);
  assert.ok(tables.lives.every((life) => life.remaining === 0 && !life.enabled));
  for (const [i, id] of residents.entries()) {
    const memory = tables.memory_versions.find((row) => row.resident_id === id);
    assert.deepEqual(memory.items.map((item) => item.text), i < 48 ? [marker + '交貨紀錄' + i] : []);
    if (i >= 48) assert.equal(tables.residents.find((row) => row.id === id).persona, '');
  }
  for (const [i, task] of work.entries()) {
    const saved = tables.tasks.find((row) => row.id === task);
    assert.equal(saved.result.report.content, marker + '私有紀錄' + (i * 48));
  }
  return backup;
}

async function checkDay(day, studies) {
  const { session, report } = await api.get(day.path);
  assert.deepEqual([session.steps_used, session.web_used, session.grant_used, report.confirmed, report.people.length], [1, 0, 1, 1, 24]);
  assert.equal(report.people.find(({ id }) => id === day.packet.resident_id).web_question, draft);
  const activity = await api.get('/activity');
  assert.equal(activity.entries.filter((row) => row.kind === 'life_committed').length, 1);
  const backup = await api.get('/aeon/export');
  absent([backup, activity, report], ...studies.map((space) => space.marker));
  const { residents, worlds, tasks, life_actions, memory_versions } = backup.tables;
  assert.deepEqual([residents.length, worlds.length, tasks.length, life_actions.length], [24, 0, 0, 1]);
  assert.equal(memory_versions.length, 24);
  assert.ok(memory_versions.every(({ items }) => items.length === 0));
  assert.equal(life_actions[0].result.web_question, draft);
  return { session, backup };
}

test('24 daily residents and two live 48 + 48 procurement studies keep separate work, budgets and backups', async (t) => {
  const { base, add } = installation(t);
  const day = await wake(base, 24);
  const initial = await checkDay(day, []);
  assert.equal(initial.session.status, 'active');
  const a = await study(base, add, '北組海桐');
  const b = await study(base, add, '南組木棉');
  const studies = [a, b];
  assert.equal(new Set([...day.resident_ids, ...a.residents, ...b.residents]).size, 216);
  for (const [here, other] of [[a, b], [b, a]]) {
    const cross = await base.agent(here.key, 'report', { task_id: other.work[0], report: { summary: '應退回' } });
    assert.equal(cross.status, 404);
    absent(cross.body, draft, other.marker);
    await denyDaily(base, here, day);
    await complete(base, here, other);
  }
  const backupA = await checkStudy(a, b, day);
  const backupB = await checkStudy(b, a, day);
  assert.deepEqual(await checkDay(day, studies), initial);
  await a.ok('aeon/import', { replace: true, backup: backupA });
  assert.notEqual((await base.agent(a.key, 'status')).status, 200);
  await checkStudy(a, b, day);
  assert.deepEqual(await checkStudy(b, a, day), backupB);
  await denyDaily(base, b, day);
  assert.deepEqual(await checkDay(day, studies), initial);
  await b.ok('aeon/import', { replace: true, backup: backupB });
  assert.notEqual((await base.agent(b.key, 'status')).status, 200);
  const afterA = await checkStudy(a, b, day);
  const afterB = await checkStudy(b, a, day);
  await api.post('/aeon/import', { replace: true, backup: initial.backup });
  assert.notEqual((await day.visit.next()).status, 200);
  const { session } = await checkDay(day, studies);
  assert.deepEqual([session.status, session.reason], ['ended', 'revoked']);
  assert.deepEqual(await checkStudy(a, b, day), afterA);
  assert.deepEqual(await checkStudy(b, a, day), afterB);
});
