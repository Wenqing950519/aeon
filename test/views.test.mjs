// What the pages read: totals, names beside codes, and the packet kept with each answer.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { addResidents, openBase, runningWorld } from './helpers.mjs';

test('a task carries the packet the AI receives, and keeps it once answered', async (context) => {
  const base = openBase(context);
  await runningWorld(base, 1, { template: 'freeform', config: { setting: '一間房間' } });
  const key = await base.key();
  const { body: received } = await base.agent(key, 'next');
  const read = (id) => base.must('GET', `/api/tasks/${id}`);
  const { packet } = await read(received.task.id);
  assert.deepEqual(packet, Object.fromEntries(Object.keys(packet).map((field) => [field, received[field]])));
  await base.agent(key, 'act', { task_id: received.task.id, action: { kind: 'pass' } });
  const done = await read(received.task.id);
  assert.deepEqual([done.packet, done.task.result], [packet, { action: { kind: 'pass' } }]);

  const { body: hosting } = await base.agent(key, 'next');
  await base.agent(key, 'report', { task_id: hosting.task.id, report: { public: '安靜。' } });
  assert.deepEqual((await read(hosting.task.id)).packet.view.intents[0].intent, { kind: 'pass' });
  const { tasks } = await base.must('GET', '/api/tasks');
  assert.ok(tasks.every((task) => task.packet === undefined && task.result?.packet === undefined));
});

test('a step by step task keeps what was seen at its last step', async (context) => {
  const base = openBase(context);
  await runningWorld(base, 1, { template: 'procurement' });
  const { id } = await base.store.get('tasks', { status: 'open' });
  await base.must('POST', `/api/tasks/${id}/paste`, { text: '{"kind":"orders"}' });
  await base.must('POST', `/api/tasks/${id}/paste`, { text: '{"kind":"finish"}' });
  const { packet } = await base.must('GET', `/api/tasks/${id}`);
  assert.deepEqual([packet.history.length, packet.view.steps_left], [1, 11]);
});

test('the review queue and the resident list need one request each', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/seed-demo', {});
  const { lessons } = await base.must('GET', '/api/lessons?status=pending');
  assert.deepEqual(lessons.map((lesson) => [lesson.resident_name, lesson.world_name]), [['米洛', '晨間港口'], ['林潮', '晨間港口']]);
  assert.equal((await base.must('GET', '/api/lessons?status=approved')).lessons.length, 0);
  const { residents } = await base.must('GET', '/api/residents');
  const xiaoman = residents.find((resident) => resident.name === '小滿');
  assert.deepEqual(xiaoman.worlds.map((world) => world.name), ['晨間港口', '暴風雨燈塔']);
  assert.deepEqual([xiaoman.tasks_done, xiaoman.memory_count, xiaoman.pending_lessons], [await base.store.count('tasks', { resident_id: xiaoman.id, status: 'done' }), 0, 0]);
  assert.ok(xiaoman.tasks_done >= 2);
});

test('the overview counts by status and mentions a world at its limit once', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/seed-demo', {});
  const { counts, attention, worlds } = await base.must('GET', '/api/overview');
  assert.equal(Object.values(counts.tasks).reduce((sum, count) => sum + count, 0), await base.store.count('tasks'));
  assert.ok(counts.tasks.done > 0);
  assert.deepEqual(counts.lessons, { pending: 2, approved: 0, rejected: 0 });
  assert.equal(attention.filter((item) => item.text.includes('晨間港口')).length, 1);
  for (const world of worlds) assert.equal(Object.keys(world.people).length, world.residents);
});

test('a name is available wherever a short code appears', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 2, { template: 'harbor' });
  const { id: taskId } = await base.store.get('tasks', { status: 'open' });
  await base.must('POST', `/api/tasks/${taskId}/paste`, { text: '{"kind":"message","to":"s02","topic":"help"}' });
  const { events, people } = await base.must('GET', `/api/worlds/${id}/events`);
  assert.equal(events.find((event) => event.kind === 'decision').to_name, '居民2');
  assert.equal(people.s02.name, '居民2');
  const { tasks } = await base.must('GET', '/api/tasks');
  assert.ok(tasks.every((task) => task.people.s02.name === '居民2'));
});

test('a database made before the newest columns opens and gains them', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'aeon-old-'));
  const file = path.join(directory, 'aeon.sqlite');
  openSqliteStore(file).close();
  const old = new DatabaseSync(file);
  old.exec('ALTER TABLE keys DROP COLUMN last_model; ALTER TABLE tasks DROP COLUMN done_via');
  old.close();
  const store = openSqliteStore(file);
  assert.deepEqual([await store.list('keys'), await store.count('tasks', { done_via: null })], [[], 0]);
  store.close();
  rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
});

test('a tidied memory asks for the admin until it is used, outdated or turned down', async (context) => {
  const base = openBase(context);
  const [id] = await addResidents(base.ctx, 1, { auto_approve: true });
  const items = [{ text: '先看總價。', kind: 'skill', importance: 7 }];
  const tidy = async (report) => {
    const { task } = await base.must('POST', '/api/tasks', { title: '整理記憶', brief: '把記憶整理好。', resident_id: id });
    const answer = await base.must('POST', `/api/tasks/${task.id}/paste`, { text: JSON.stringify({ summary: '整理好了', ...report }) });
    return { taskId: task.id, answer };
  };
  const waiting = async () => (await base.must('GET', '/api/overview')).attention.filter((item) => item.kind === 'memory_tidy');

  const first = await tidy({ memory_items: items, lesson: '整理時先合併重複的。' });
  assert.equal(first.answer.lesson.status, 'pending', 'approving it now would outdate the tidied list');
  const [item] = await waiting();
  assert.deepEqual([item.task_id, item.target_type, item.target_id, item.resident_id, item.resident_name, item.text], [first.taskId, 'task', first.taskId, id, '居民1', '居民1的記憶整理好了，等你看過再更新。']);
  await base.must('POST', `/api/residents/${id}/memory/edit`, { items });
  assert.deepEqual(await waiting(), []);

  const second = await tidy({ memory_items: items });
  assert.equal((await waiting()).length, 1);
  await base.must('POST', `/api/tasks/${second.taskId}/cancel`, {});
  assert.deepEqual(await waiting(), []);
  const plain = await tidy({});
  assert.deepEqual(await waiting(), []);
  assert.equal((await base.admin('POST', `/api/tasks/${plain.taskId}/cancel`, {})).body.error.code, 'task_closed');
});
