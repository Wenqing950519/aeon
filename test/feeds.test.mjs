// What the dashboard keeps of AEON's answers: the activity logs, and the last answer to every question.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBase, runningWorld } from './helpers.mjs';

// The dashboard's own request code, talking to this AEON. answered(path, response) sees everything that came back.
function browse(context, base, answered) {
  const { location, fetch } = globalThis;
  context.after(() => Object.assign(globalThis, { location, fetch }));
  globalThis.location = new URL('http://127.0.0.1:8800');
  globalThis.fetch = async (path, options) => {
    const response = await base.handle(new Request(`http://127.0.0.1:8800${path}`, options));
    answered(path, response);
    return response;
  };
}

test('asking again while nothing changed brings the same data without sending it again', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/tasks', { title: '等著的', brief: '做事。' });
  const statuses = [];
  browse(context, base, (path, response) => statuses.push(response.status));
  const { api } = await import('../public/js/api.mjs');
  const first = await api.get('/tasks/board');
  first.columns.open.tasks.length = 0; // What a page does with its copy is its own business.
  const second = await api.get('/tasks/board');
  assert.deepEqual([second.columns.open.total, second.columns.open.tasks.length], [1, 1]);
  assert.deepEqual(statuses, [200, 304]);
  // Many other questions in between push the answer out. Then it is simply sent again.
  for (let index = 0; index < 30; index += 1) await api.get('/tasks', { query: { from: index } });
  statuses.length = 0;
  assert.deepEqual((await api.get('/tasks/board')).columns.open.tasks[0].title, '等著的');
  assert.deepEqual(statuses, [200]);
  await base.must('POST', '/api/tasks', { title: '新來的', brief: '做事。' });
  assert.equal((await api.get('/tasks/board')).columns.open.tasks[0].title, '新來的');
  await assert.rejects(api.get('/tasks/tsk_none'), { code: 'not_found' });
});

test('a log that could not be read once is read again, and after that only what is new', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 2, { template: 'harbor' });
  const answers = [];
  browse(context, base, (path, response) => {
    answers.push([new URL(path, 'http://127.0.0.1').searchParams.get('after'), response.status]);
    if (answers.length === 1) throw new Error('offline');
  });
  const { worldActivity } = await import('../public/js/feeds.mjs');
  const whole = async () => (await base.must('GET', `/api/worlds/${id}/events`)).events;
  await assert.rejects(worldActivity(id), { code: 'unreachable' });
  // Two parts of a page that ask at once share one request.
  const [{ events, people }, same] = await Promise.all([worldActivity(id), worldActivity(id)]);
  assert.deepEqual([events, same.events, people.s02.name], [await whole(), events, '居民2']);
  const last = String(events.length);
  await worldActivity(id);
  await worldActivity(id);
  assert.deepEqual(answers, [['0', 200], ['0', 200], [last, 200], [last, 304]]);
  await base.must('POST', `/api/worlds/${id}/pause`, {});
  assert.deepEqual((await worldActivity(id)).events, await whole());
});

test('only the logs of the worlds that were opened last stay in memory', async (context) => {
  const base = openBase(context);
  const worlds = [];
  for (let count = 0; count < 5; count += 1) worlds.push(await runningWorld(base, 2, { template: 'harbor' }));
  const starts = [];
  browse(context, base, (path) => starts.push(new URL(path, 'http://127.0.0.1').searchParams.get('after')));
  const { worldActivity } = await import('../public/js/feeds.mjs');
  for (const index of [0, 1, 2, 3, 0, 4]) await worldActivity(worlds[index].id);
  starts.length = 0;
  for (const index of [0, 4, 1]) await worldActivity(worlds[index].id);
  assert.deepEqual(starts.map((after) => after === '0'), [false, false, true]);
});
