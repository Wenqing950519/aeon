// Clearing the demo keeps its promise: what the person made or changed stays.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBase } from './helpers.mjs';

test('a demo resident the person worked with stays, with that work', async (context) => {
  const base = openBase(context);
  const { residents: [learner, bystander, asked, edited, taught, waiting] } = await base.must('POST', '/api/aeon/seed-demo', {});
  // Approving what the demo itself proposed is part of looking around.
  const { lessons } = await base.must('GET', '/api/lessons?status=pending');
  assert.deepEqual(lessons.map(({ resident_id: id }) => id).sort(), [learner, bystander].sort());
  await base.must('POST', `/api/lessons/${lessons[0].id}/review`, { decision: 'approve' });
  const assign = async (id) => (await base.must('POST', '/api/tasks', { title: '寫報告', brief: '寫一段話。', resident_id: id })).task;
  const task = await assign(asked);
  await base.must('POST', `/api/tasks/${task.id}/paste`, { text: '我花了一個下午寫的報告。' });
  await assign(waiting);
  base.clock.minutes(1);
  await base.must('PATCH', `/api/residents/${edited}`, { persona: '我改寫過的個性。' });
  await base.must('POST', `/api/residents/${taught}/memory/add`, { text: '我寫的記憶。' });

  const { removed, kept } = await base.must('POST', '/api/aeon/clear-demo', {});
  assert.deepEqual([removed, kept.map(({ id, why }) => [id, why])], [{ worlds: 3, residents: 2 }, [[asked, ['task']], [edited, ['profile']], [taught, ['memory']], [waiting, ['task']]]]);
  const { task: found } = await base.must('GET', `/api/tasks/${task.id}`);
  assert.equal(found.result.report.content, '我花了一個下午寫的報告。');
  assert.equal((await base.must('GET', `/api/residents/${edited}`)).resident.persona, '我改寫過的個性。');
  assert.deepEqual((await base.must('GET', '/api/worlds')).worlds, []);
  assert.equal((await base.must('POST', '/api/verify', await base.must('GET', '/api/aeon/export'))).ok, true);
});

test('a sample lesson put in other words, or kept with a note, is the person\'s own work', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/seed-demo', {});
  const { lessons: [first, second] } = await base.must('GET', '/api/lessons?status=pending');
  await base.must('POST', `/api/lessons/${first.id}/review`, { decision: 'approve', text: '手改的專案規定。' });
  await base.must('POST', `/api/lessons/${second.id}/review`, { decision: 'reject', note: '這條要先問過大家。' });
  const { removed, kept } = await base.must('POST', '/api/aeon/clear-demo', {});
  assert.deepEqual([removed.residents, kept.map(({ id }) => id).sort()], [4, [first.resident_id, second.resident_id].sort()]);
  assert.ok(kept.every(({ why }) => why.join() === 'lesson'));
  const { memory } = await base.must('GET', `/api/residents/${first.resident_id}`);
  assert.deepEqual(memory.items.map(({ text }) => text), ['手改的專案規定。']);
  assert.equal((await base.must('GET', `/api/lessons?status=rejected&resident=${second.resident_id}`)).lessons[0].note, '這條要先問過大家。');
});

test('work handed to a demo resident while the demo is being cleared is not lost', async (context) => {
  const base = openBase(context);
  const { residents: [first] } = await base.must('POST', '/api/aeon/seed-demo', {});
  const { commit } = base.store;
  let isFirst = true;
  base.store.commit = async (operations) => {
    if (isFirst) {
      isFirst = false;
      await base.must('POST', '/api/tasks', { title: '趕在清除前', brief: '寫一段話。', resident_id: first });
    }
    return commit(operations);
  };
  assert.deepEqual((await base.must('POST', '/api/aeon/clear-demo', {})).kept.map(({ id }) => id), [first]);
  assert.equal(await base.store.count('tasks', { resident_id: first, kind: 'assignment' }), 1);
});

const givenUp = async (base, also) => {
  if (!also.length) return base.must('POST', '/api/aeon/clear-demo', { also });
  const { preview } = await base.must('GET', '/api/aeon/clear-demo');
  return base.must('POST', '/api/aeon/clear-demo', { also, preview });
};
const reasonsOf = ({ kept }) => Object.fromEntries(kept.map(({ name, why }) => [name, why.sort()]));

test('a note on an alert keeps its world and whoever lives there, until the person gives the world up', async (context) => {
  const base = openBase(context);
  const { worlds: { freeform }, residents } = await base.must('POST', '/api/aeon/seed-demo', {});
  const [{ id: alert }] = await base.store.list('alerts', { where: { world_id: freeform, status: 'open' } });
  await base.must('POST', `/api/alerts/${alert}/ack`, { note: '這個網址是我放的，下次要換掉。' });
  const { preview, ...listed } = await base.must('GET', '/api/aeon/clear-demo');
  assert.match(preview, /^[0-9a-f]{64}$/);
  assert.deepEqual(listed.removed, { worlds: 2, residents: 3 });
  assert.deepEqual(reasonsOf(listed), { 暴風雨燈塔: ['alert'], 蘇晴: ['demo_world'], 老周: ['demo_world'], 小滿: ['demo_world'] });
  assert.deepEqual(listed.kept[0], { type: 'world', id: freeform, name: '暴風雨燈塔', may_go: true, residents: 3, why: ['alert'] });
  assert.equal(await base.store.count('worlds'), 3, 'looking changes nothing');

  assert.deepEqual(await givenUp(base, []), listed);
  assert.equal((await base.must('GET', '/api/alerts?status=acked')).alerts[0].ack_note, '這個網址是我放的，下次要換掉。');
  // The button is still there, because this world could go as well.
  assert.equal((await base.must('GET', '/api/overview')).has_demo, true);
  assert.deepEqual(await givenUp(base, [freeform]), { removed: { worlds: 1, residents: 3 }, kept: [] });
  assert.deepEqual([await base.store.count('worlds'), await base.store.count('residents', { id: { in: residents } }), (await base.must('GET', '/api/overview')).has_demo], [0, 0, false]);
});

test('what a person gives up goes with everything in it, except what something of theirs still needs', async (context) => {
  const base = openBase(context);
  const { residents: [written, asked, invited], worlds: { harbor } } = await base.must('POST', '/api/aeon/seed-demo', {});
  await base.must('POST', `/api/residents/${written}/memory/add`, { text: '我寫的記憶。' });
  const { task } = await base.must('POST', '/api/tasks', { title: '寫報告', brief: '寫一段話。', resident_id: asked });
  await base.must('POST', `/api/tasks/${task.id}/paste`, { text: '我花了一個下午寫的報告。' });
  await base.must('POST', '/api/worlds', { name: '我的世界', template: 'freeform', residents: [invited], config: { setting: '海邊。' } });
  const { key } = await base.must('POST', '/api/keys', { label: '只進港口', scope: { type: 'world', world_id: harbor } });
  const { preview, ...listed } = await base.must('GET', '/api/aeon/clear-demo');
  assert.match(preview, /^[0-9a-f]{64}$/);
  assert.deepEqual(Object.fromEntries(listed.kept.map(({ name, why, may_go: mayGo }) => [name, [why.filter((one) => one !== 'demo_world').join(), mayGo]])), {
    晨間港口: ['key', true], 林潮: ['memory', true], 米洛: ['task', true], 阿岑: ['world', false], 蘇晴: ['', true], 老周: ['', true], 小滿: ['', true],
  });
  const { removed, kept } = await givenUp(base, [written, asked, invited, harbor]);
  assert.deepEqual([removed, kept.map(({ name, why }) => [name, why])], [{ worlds: 3, residents: 5 }, [['阿岑', ['world']]]]);
  assert.equal((await base.must('GET', '/api/keys')).keys.find(({ id }) => id === key.id).status, 'revoked');
  // Nothing more could go, so the page offers the sample anew.
  assert.equal((await base.must('GET', '/api/overview')).has_demo, false);
  assert.equal((await base.must('POST', '/api/verify', await base.must('GET', '/api/aeon/export'))).ok, true);
  for (const path of ['/api/home', '/api/residents', '/api/tasks', '/api/alerts', '/api/lab', '/api/activity']) await base.must('GET', path);
});

test('what an AI of theirs did in a sample world stays as well', async (context) => {
  const base = openBase(context);
  const { worlds: { freeform } } = await base.must('POST', '/api/aeon/seed-demo', {});
  await base.must('POST', `/api/worlds/${freeform}/open-round`, {});
  const key = await base.key();
  const { body: { task } } = await base.agent(key, 'next');
  assert.equal((await base.agent(key, 'act', { task_id: task.id, action: { kind: 'intent', do: '把燈油加滿。' } })).status, 200);
  const { kept } = await givenUp(base, []);
  assert.deepEqual(kept.filter(({ type }) => type === 'world').map(({ id, why }) => [id, why]), [[freeform, ['ai']]]);
});

test('a note written while the sample is being cleared is not lost', async (context) => {
  const base = openBase(context);
  const { worlds: { harbor } } = await base.must('POST', '/api/aeon/seed-demo', {});
  const [{ id: alert }] = await base.store.list('alerts', { where: { world_id: harbor, status: 'open' } });
  const { commit } = base.store;
  let isFirst = true;
  base.store.commit = async (operations) => {
    if (isFirst) {
      isFirst = false;
      await base.must('POST', `/api/alerts/${alert}/ack`, { note: '趕在清除前寫的。' });
    }
    return commit(operations);
  };
  const { kept } = await givenUp(base, []);
  assert.equal(kept.find(({ id }) => id === harbor)?.why.join(), 'alert');
  assert.equal((await base.store.get('alerts', { id: alert })).ack_note, '趕在清除前寫的。');
});
