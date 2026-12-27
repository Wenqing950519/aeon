// What an answer was made from: the resident as they were when an AI took the task or when a person copied it,
// whatever happened to them before the answer came back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase, runningWorld } from './helpers.mjs';

const assign = async (base, resident) => (await base.must('POST', '/api/tasks', { title: '想名字', brief: '想三個攤位名稱。', resident_id: resident })).task.id;
const learn = (base, id, text) => base.must('POST', `/api/residents/${id}/memory/add`, { text });
const givenTo = async (base, id) => (await base.must('GET', `/api/tasks/${id}`)).packet.you;
const facts = ({ name, persona, memory }) => [name, persona, memory.items.map(({ text }) => text)];

test('a finished task shows the resident an AI was given, not who they have become', async (context) => {
  const base = openBase(context);
  const [id] = await addResidents(base.ctx, 1, { persona: '保守' });
  await learn(base, id, '先看價錢');
  const taskId = await assign(base, id);
  const key = await base.key();
  const { body: { you } } = await base.agent(key, 'next');
  assert.deepEqual(facts(you), ['居民1', '保守', ['先看價錢']]);

  await base.must('PATCH', `/api/residents/${id}`, { persona: '積極', name: '新名字' });
  await learn(base, id, '後來才學到');
  assert.deepEqual(facts(await givenTo(base, taskId)), facts(you), 'while the AI is still at work');
  assert.equal((await base.agent(key, 'report', { task_id: taskId, report: { summary: '三個名字' } })).status, 200);
  assert.deepEqual(facts(await givenTo(base, taskId)), facts(you), 'after it answered');
});

test('an AI that reads its task again is given the resident of that moment', async (context) => {
  const base = openBase(context);
  const [id] = await addResidents(base.ctx, 1, { persona: '保守' });
  const taskId = await assign(base, id);
  const key = await base.key();
  await base.agent(key, 'next');
  for (const persona of ['積極', '衝動']) await base.must('PATCH', `/api/residents/${id}`, { persona });
  assert.equal((await base.agent(key, 'next')).body.you.persona, '衝動');
  await base.must('PATCH', `/api/residents/${id}`, { persona: '安靜' });
  await base.agent(key, 'report', { task_id: taskId, report: { summary: '好了' } });
  assert.equal((await givenTo(base, taskId)).persona, '衝動');
});

test('a pasted answer is kept with the text that was copied', async (context) => {
  const base = openBase(context);
  const [id, other] = await addResidents(base.ctx, 2, { persona: '保守' });
  const taskId = await assign(base, id);
  const { prompt, memory_version, profile_version } = await base.must('GET', `/api/tasks/${taskId}/prompt`);
  assert.match(prompt, /保守/);
  await base.must('PATCH', `/api/residents/${id}`, { persona: '積極' });
  await learn(base, id, '新決定');

  const paste = (more) => base.admin('POST', `/api/tasks/${taskId}/paste`, { text: '{"summary":"三個名字"}', ...more });
  const theirs = (await base.must('GET', `/api/residents/${other}`)).memory.id;
  for (const wrong of [{ memory_version: theirs }, { memory_version: 'mv_none' }, { profile_version: 'none' }]) {
    assert.equal((await paste(wrong)).body.error.code, 'copy_again', JSON.stringify(wrong));
  }
  assert.equal((await paste({ memory_version, profile_version })).status, 200);
  assert.deepEqual(facts(await givenTo(base, taskId)), ['居民1', '保守', []]);
});

test('an answer that names no text counts as made from the only text there was', async (context) => {
  const base = openBase(context);
  const [id] = await addResidents(base.ctx, 1);
  await base.must('PATCH', `/api/residents/${id}`, { persona: '積極' });
  base.clock.minutes(1);
  const taskId = await assign(base, id);
  await base.must('POST', `/api/tasks/${taskId}/paste`, { text: '{"summary":"三個名字"}' });
  assert.equal((await givenTo(base, taskId)).persona, '積極');
});

test('the activity log of a world names the memory a pasted decision was made with', async (context) => {
  const base = openBase(context);
  const { id, residents: [resident] } = await runningWorld(base, 1, { template: 'harbor' });
  const { id: taskId } = await base.store.get('tasks', { kind: 'turn', status: 'open' });
  const { memory_version, profile_version } = await base.must('GET', `/api/tasks/${taskId}/prompt`);
  await learn(base, resident, '新決定');
  await base.must('POST', `/api/tasks/${taskId}/paste`, { text: '{"kind":"pass"}', memory_version, profile_version });
  const [decision] = await base.store.list('events', { where: { world_id: id, kind: 'decision' } });
  assert.equal(decision.data.memory_version, memory_version);
  assert.deepEqual((await givenTo(base, taskId)).memory.items, []);
});
