// What the pages read: totals, names beside codes, and the packet kept with each answer.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { openBase, runningWorld } from './helpers.mjs';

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

  const host = await base.key({ type: 'host' });
  const { body: hosting } = await base.agent(host, 'next');
  await base.agent(host, 'report', { task_id: hosting.task.id, report: { public: '安靜。' } });
  assert.deepEqual((await read(hosting.task.id)).packet.view.intents[0].intent, { kind: 'pass' });
  const { tasks } = await base.must('GET', '/api/tasks');
  assert.ok(tasks.every((task) => task.packet === undefined && task.result?.packet === undefined));
});

test('a step by step task keeps what was seen at its last step', async (context) => {
  const base = openBase(context);
  await runningWorld(base, 1, { template: 'procurement' });
  const { id } = await base.store.get('tasks', { status: 'open' });
  await base.must('POST', `/api/tasks/${id}/paste`, { text: '{"kind":"orders"}', step: 1 });
  await base.must('POST', `/api/tasks/${id}/paste`, { text: '{"kind":"finish"}', step: 2 });
  const { packet } = await base.must('GET', `/api/tasks/${id}`);
  assert.deepEqual([packet.history.length, packet.view.steps_left], [1, 11]);
});

test('the review queue and the resident list need one request each', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/seed-demo', {});
  const { lessons } = await base.must('GET', '/api/lessons?status=pending');
  assert.deepEqual(lessons.map((lesson) => [lesson.resident_name, lesson.world_name]), [['林潮', '晨間港口'], ['米洛', '晨間港口']]);
  assert.equal((await base.must('GET', '/api/lessons?status=approved')).lessons.length, 0);
  const { residents } = await base.must('GET', '/api/residents');
  const xiaoman = residents.find((resident) => resident.name === '小滿');
  assert.deepEqual(xiaoman.worlds, { total: 2, latest: ['暴風雨燈塔', '晨間港口'] });
  assert.deepEqual([xiaoman.tasks_done, xiaoman.memory_count, xiaoman.pending_lessons], [await base.store.count('tasks', { resident_id: xiaoman.id, status: 'done' }), 0, 0]);
  assert.ok(xiaoman.tasks_done >= 2);
});

test('the lab counts by status, agrees with the numbers beside every page, and mentions a world at its limit once', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/seed-demo', {});
  const { counts, residents } = await base.must('GET', '/api/lab');
  const { attention } = await base.must('GET', '/api/home');
  assert.equal(Object.values(counts.tasks).reduce((sum, count) => sum + count, 0), await base.store.count('tasks'));
  assert.ok(counts.tasks.done > 0);
  assert.deepEqual(counts.lessons, { pending: 2, approved: 0, rejected: 0 });
  assert.equal(attention.items.filter((item) => item.text.includes('晨間港口')).length, 1);
  assert.equal(attention.total, attention.items.length);
  assert.equal(residents.length, 6);
  const { counts: beside, needs_you: waiting, has_demo: hasDemo } = await base.must('GET', '/api/overview');
  const { open, claimed } = counts.tasks;
  assert.deepEqual([beside.open_tasks, beside.claimed_tasks, beside.pending_lessons, beside.running_worlds, waiting, hasDemo], [open, claimed, 2, counts.worlds.running, attention.total, true]);
  assert.equal(beside.open_alerts, Object.values(counts.alerts).reduce((sum, count) => sum + count, 0));
});

test('a name is available wherever a short code appears', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 2, { template: 'harbor' });
  const { id: taskId } = await base.store.get('tasks', { status: 'open' });
  await base.must('POST', `/api/tasks/${taskId}/paste`, { text: '{"kind":"message","to":"s02","topic":"help"}' });
  const { events, people } = await base.must('GET', `/api/worlds/${id}/events`);
  assert.equal(people[events.find((event) => event.kind === 'decision').data.action.to].name, '居民2');
  const { entries } = await base.must('GET', '/api/activity');
  assert.equal(entries.find((event) => event.kind === 'decision').people.s02.name, '居民2');
  const { tasks } = await base.must('GET', '/api/tasks');
  assert.ok(tasks.every((task) => task.people.s02.name === '居民2'));
});

test('a database made before the newest columns opens and gains them', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'aeon-old-'));
  const file = path.join(directory, 'aeon.sqlite');
  openSqliteStore(file).close();
  const old = new DatabaseSync(file);
  old.exec('DROP INDEX task_finished; DROP INDEX task_kind_finished; DROP INDEX task_world_finished; ALTER TABLE keys DROP COLUMN last_model; ALTER TABLE tasks DROP COLUMN done_via; PRAGMA user_version = 0');
  old.close();
  const store = openSqliteStore(file);
  assert.deepEqual([await store.list('keys'), await store.count('tasks', { done_via: null })], [[], 0]);
  store.close();
  rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
});
