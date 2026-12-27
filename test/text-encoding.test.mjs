import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimAll, openBase, runningWorld } from './helpers.mjs';

const GARBLED = 'Alice ?? door???? hello';
const QUESTION = '真的嗎???????';

function refused({ status, body }) {
  assert.deepEqual([status, body.error?.code], [422, 'garbled_text']);
}

test('a pasted report with lost characters leaves its assignment open for a corrected report', async (t) => {
  const base = openBase(t);
  const { task: { id } } = await base.must('POST', '/api/tasks', { title: '檢查', brief: '交回報告' });
  const path = `/api/tasks/${id}/paste`;
  const send = (text, take) => base.admin('POST', path, { text, take });
  const garbledReport = JSON.stringify({ summary: '????', content: '????????' });
  for (const [text, take] of [
    [garbledReport], [garbledReport, 'all'], ['????'],
    ['```json\n{"report":{"summary":"檢查過了","content":"\\u003f\\u003f\\u003f\\u003f"}}\n```'],
    [JSON.stringify({ summary: '檢查過了', content: GARBLED })],
    [JSON.stringify({ summary: 'done', content: '??? coffee ?? account ???' })],
    [JSON.stringify({ summary: '???', content: '?' })],
  ]) {
    refused(await send(text, take));
    const { status, result } = await base.store.get('tasks', { id });
    assert.deepEqual([status, result], ['open', null]);
    assert.equal(await base.store.count('events', { kind: 'assignment_reported' }), 0);
  }
  const report = { summary: QUESTION, content: '範例程式\n```js\nconst value = entry?.name ?? fallback;\n```' };
  assert.equal((await send(JSON.stringify(report))).status, 200);
  assert.deepEqual((await base.store.get('tasks', { id })).result.report, report);
});

test('lost characters in a resident name cannot be saved, and a real question is kept', async (t) => {
  const base = openBase(t);
  for (const name of ['??1', '?', '?Amy', '??A', '3???', 'Amy??7', '4??D']) refused(await base.admin('POST', '/api/residents', { name }));
  refused(await base.admin('POST', '/api/residents', { name: 'Amy', persona: '? Python ??? API,?? coffee' }));
  assert.equal(await base.store.count('residents'), 0);
  const { resident: { id } } = await base.must('POST', '/api/residents', { name: '居民1', persona: QUESTION });
  assert.equal((await base.store.get('residents', { id })).persona, QUESTION);
});

test('a damaged decision is refused over the agent API while the claim remains usable', async (t) => {
  const base = openBase(t);
  const { id, residents } = await runningWorld(base, 1, { template: 'freeform', config: { setting: '車站' } });
  const [{ key, taskId }] = await claimAll(base, residents, id);
  const act = (words) => base.agent(key, 'act', { task_id: taskId, action: { kind: 'intent', do: '敲門', say: words } });
  refused(await act(GARBLED));
  assert.equal((await base.store.get('tasks', { id: taskId })).status, 'claimed');
  assert.equal(await base.store.count('events', { world_id: id, kind: 'decision' }), 0);
  assert.equal((await act(QUESTION)).status, 200);
  const [{ data }] = await base.store.list('events', { where: { world_id: id, kind: 'decision' } });
  assert.equal(data.action.say, QUESTION);
});

test('a pasted round can keep another resident’s decision while refusing damaged text', async (t) => {
  const base = openBase(t);
  const { id } = await runningWorld(base, 2, { template: 'freeform', config: { setting: '車站' } });
  const path = `/api/worlds/${id}`;
  const { people } = await base.must('GET', `${path}/prompt`);
  const answers = { s01: { kind: 'intent', do: GARBLED }, s02: { kind: 'pass' } };
  const { results } = await base.must('POST', `${path}/paste`, { text: JSON.stringify(answers), people: people.map(({ task_id }) => ({ task_id })) });
  assert.deepEqual(results.map(({ accepted }) => accepted), [false, true]);
  assert.match(results[0].message, /原文/);
  assert.equal((await base.store.get('tasks', { id: people[0].task_id })).status, 'open');
  assert.equal(await base.store.count('events', { world_id: id, kind: 'decision' }), 1);
});

test('a pasted choice or review with damaged words can be retried at the same revision', async (t) => {
  const base = openBase(t);
  const { resident: { id } } = await base.must('POST', '/api/residents', { name: '小陳' });
  const path = `/api/residents/${id}/life`;
  await base.must('POST', `${path}/prompt`, {});
  const paste = (revision, value) => base.admin('POST', `${path}/paste`, { revision, text: JSON.stringify(value) });
  const choice = { kind: 'reflect', intent: '想一想', reason: QUESTION };
  refused(await paste(0, { ...choice, reason: GARBLED }));
  const pending = await paste(0, choice);
  assert.equal(pending.body.stage, 'review');
  refused(await paste(pending.body.revision, { open_question: '????' }));
  const saved = await paste(pending.body.revision, { open_question: QUESTION });
  assert.deepEqual([saved.body.stage, saved.body.open_question], ['saved', QUESTION]);
});
