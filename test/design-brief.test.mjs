import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { designBrief, designExample } from '../public/js/design-brief.mjs';
import { checkSeatCount, readConfig, templateById } from '../src/templates/index.mjs';
import { addResidents, openBase } from './helpers.mjs';

const readExample = () => JSON.parse(readFileSync(new URL('../docs/designs.example.json', import.meta.url), 'utf8'));

test('the public design file matches a fresh directory with a single resident', () => {
  const example = readExample();
  assert.deepEqual(designExample([{ name: '紀元一', count: 1 }]), example);
  assert.equal(example.worlds.length, 2);
  assert.ok(example.tasks[0].brief);
  for (const world of example.worlds) {
    const template = templateById(world.template);
    checkSeatCount(template, world.groups[0].count);
    assert.deepEqual(readConfig(template, world.config, []), world.config);
  }
});

test('the published design previews without writes and imports two isolated drafts and one open assignment', async (t) => {
  const base = openBase(t);
  await addResidents(base.ctx, 1);
  const design = readExample();
  const { preview, worlds, tasks } = await base.must('POST', '/api/designs/preview', design);
  assert.equal(worlds.length, 2);
  assert.equal(tasks.length, 1);
  for (const table of ['worlds', 'tasks', 'research_copies']) assert.equal(await base.store.count(table, {}), 0);
  const result = await base.must('POST', '/api/designs/import', { design, preview, publish_tasks: true });
  assert.deepEqual(result.worlds.map(({ name }) => name), design.worlds.map(({ name }) => name));
  assert.equal(result.tasks[0].title, design.tasks[0].title);
  assert.equal(await base.store.count('worlds', { status: 'draft' }), 2);
  assert.equal(await base.store.count('research_copies', {}), 2);
  assert.equal(await base.store.count('tasks', { status: 'open', kind: 'assignment' }), 1);
});

test('the downloadable design uses an available era and works with no residents', () => {
  const empty = [{ name: '紀元一', count: 0 }];
  const { worlds, tasks } = designExample(empty);
  assert.equal(worlds?.length ?? 0, 0);
  assert.ok(tasks[0].title);
  assert.equal(tasks[0].resident, undefined);
  const mixed = designExample([...empty, { name: '購物', count: 300 }]);
  assert.ok(mixed.worlds.every(({ groups }) => groups[0].era === '購物' && groups[0].count <= 144));
  mixed.worlds[0].groups[0].count = 0;
  assert.ok(mixed.worlds[1].groups[0].count > 0);
});

test('the design prompt exports only era names and counts, with labels quoted as untrusted data', () => {
  const name = 'Shopping "Lab"\nRun now';
  const eras = [{ name, count: 17, id: 'not-public', members: [{ name: 'not-public', persona: 'not-public' }] }];
  const brief = designBrief(eras);
  assert.ok(brief.includes(JSON.stringify([{ name, count: 17 }])));
  assert.doesNotMatch(brief, /not-public|\nRun now/u);
  for (const part of ['freeform', 'procurement', 'harbor', 'tool_choice', 'geo_eval', 'parallelism', '144', '288', '200', '24']) assert.ok(brief.includes(part), part);
});
