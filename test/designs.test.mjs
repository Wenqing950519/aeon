import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase } from './helpers.mjs';

const preview = '/api/designs/preview';
const save = '/api/designs/import';
const harbor = { name: 'Mooring', template: 'harbor', groups: [{ era: '紀元一' }], parallelism: 1 };
const task = { title: 'Explore', brief: 'Compare two commute routes.' };
const counts = (base) => Promise.all(['worlds', 'tasks', 'residents', 'snapshots', 'events'].map((table) => base.store.count(table)));
const inspect = (base, design) => base.must('POST', preview, design);
const submit = (base, design, token) => base.must('POST', save, { design, preview: token, publish_tasks: true });

test('mixed design preview is read-only, then one confirmation creates isolated drafts and assignments exactly once', async (t) => {
  const b = openBase(t);
  const [id] = await addResidents(b.ctx, 2);
  await b.must('POST', '/api/eras', { name: 'Buyers', kind: 'profiles', initial: { profiles: [{ name: 'Taylor' }] } });
  await b.must('POST', '/api/eras', { name: 'Empty', kind: 'blank', initial: { count: 4 } });
  const groups = [{ era: '紀元一', count: 1 }, { era: 'Buyers' }, { era: 'Empty', count: 2 }];
  const worlds = [harbor, { name: 'Park', template: 'freeform', groups, config: { setting: 'A park.' } },
    { name: 'Cloud', template: 'procurement', residents: [id] }];
  const tasks = [{ ...task, resident: '居民1' }, { ...task, title: 'Report', deliverable: 'A table.' }];
  const design = { worlds, tasks };
  const before = await counts(b);
  const draft = await inspect(b, design);
  assert.deepEqual(draft.worlds[1].people.map((p) => p.era), ['紀元一', 'Buyers', 'Empty', 'Empty']);
  assert.equal(draft.tasks[0].resident, '居民1');
  assert.equal(draft.worlds[0].parallelism, 1);
  assert.equal(draft.worlds[1].config.setting, 'A park.');
  assert.equal(draft.tasks[1].deliverable, 'A table.');
  assert.equal((await b.admin('POST', save, { design, preview: draft.preview })).status, 422);
  assert.deepEqual(before, await counts(b));
  const results = await Promise.all([submit(b, design, draft.preview), submit(b, design, draft.preview)]);
  assert.deepEqual(results.map((r) => r.repeated).sort(), [false, true]);
  assert.deepEqual(results[0].worlds, results[1].worlds);
  assert.deepEqual(results[0].tasks, results[1].tasks);
  const stored = await b.store.list('worlds');
  assert.equal(stored.length, 3);
  assert.ok(stored.every((w) => w.status === 'draft' && w.id.startsWith('lab_')));
  const seats = await b.store.list('seats');
  assert.equal(new Set(seats.map((s) => s.resident_id)).size, 7);
  assert.ok(seats.every((s) => s.resident_id.startsWith('copy_')));
  assert.equal(await b.store.count('tasks', { status: 'open' }), 2);
  const claimed = await b.agent(await b.key(), 'next');
  assert.equal(claimed.body.task.id, results[0].tasks[0].task_id);
  assert.equal((await b.store.get('tasks', { id: claimed.body.task.id })).resident_id, id);
  const backup = await b.must('GET', '/api/aeon/export');
  const fresh = openBase(t);
  await fresh.must('POST', '/api/aeon/import', { backup });
  assert.equal((await submit(fresh, { tasks, worlds }, draft.preview)).repeated, true);
  assert.equal(await fresh.store.count('worlds'), 3);
  const invalid = { tasks: [{ ...task, resident_id: seats[0].resident_id }] };
  assert.equal((await b.admin('POST', preview, invalid)).status, 422);
});

test('bad row, empty or overfull designs and altered previews cannot leave partial drafts or tasks', async (t) => {
  const b = openBase(t);
  await addResidents(b.ctx, 1);
  const design = { worlds: [harbor], tasks: [task] };
  const before = await counts(b);
  const { preview: token } = await inspect(b, design);
  const wrong = { worlds: [harbor], tasks: [task, { title: 'Missing brief' }] };
  const error = await b.admin('POST', preview, wrong);
  assert.equal(error.status, 422);
  assert.match(error.body.error.message, /任務.*2/);
  for (const bad of [{}, { worlds: [] }, wrong, { tasks: [task], keys: [] }, { worlds: [harbor, { ...harbor, template: 'unknown' }] },
    { worlds: [{ ...harbor, groups: [{ era: '紀元一', count: 2 }] }] }, { worlds: [{ ...harbor, residents: [] }] },
    { worlds: [{ ...harbor, groups: [...harbor.groups, ...harbor.groups] }] }, { tasks: [{ ...task, resident: 'Missing' }] }, { tasks: [{ ...task, resident_id: '' }] },
    { worlds: [{ ...harbor, status: 'running' }] }, { tasks: Array(201).fill(task) }, { worlds: Array(25).fill(harbor) }]) {
    assert.equal((await b.admin('POST', preview, bad)).status, 422);
  }
  for (const changed of [wrong, { tasks: [task] }, { ...design, tasks: [{ ...task, brief: 'changed' }] }]) {
    assert.equal((await b.admin('POST', save, { design: changed, preview: token, publish_tasks: true })).status, 422);
  }
  assert.deepEqual(before, await counts(b));
  await addResidents(b.ctx, 1);
  assert.equal((await b.admin('POST', save, { design, preview: token, publish_tasks: true })).status, 422);
  assert.equal((await b.admin('POST', preview, { tasks: [{ ...task, resident: '居民1' }] })).status, 422);
  assert.equal(await b.store.count('worlds'), 0);
  assert.equal(await b.store.count('tasks'), 0);
});

test('batch imports handle two full-size labs and 200 assignments, reject more than 288 seats', async (t) => {
  const b = openBase(t);
  await b.must('POST', '/api/eras', { name: 'Full', kind: 'blank', initial: { count: 144 } });
  const item = { ...harbor, groups: [{ era: 'Full' }], parallelism: 48 };
  const worlds = [item, { ...item, name: 'Another' }];
  const tasks = Array.from({ length: 200 }, (_, i) => ({ ...task, title: 'Batch ' + i }));
  const design = { worlds, tasks };
  assert.equal((await b.admin('POST', preview, { worlds: [...worlds, item] })).status, 422);
  const plan = await inspect(b, design);
  const result = await submit(b, design, plan.preview);
  assert.equal(result.tasks.length, 200);
  assert.equal(result.worlds.length, 2);
  assert.equal(await b.store.count('research_copies'), 288);
  assert.equal(await b.store.count('tasks'), 200);
});
