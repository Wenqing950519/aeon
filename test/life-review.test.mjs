// The same clipboard text can be used twice. Only the first paste should count as a choice.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase } from './helpers.mjs';

const choice = { kind: 'read', source: 'roster', intent: '查值班日', reason: '想避開沒人的時間' };
const review = { open_question: '哪一天有人？', lesson: '週末再去', goal: { action: 'set', text: '找到當班志工' }, publish: true };

async function choose(t, first, resident = {}) {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1, resident);
  await base.must('POST', '/api/life', { residents: [id], enabled: true, social: true, grant: 1 });
  const path = '/api/residents/' + id + '/life';
  const open = () => base.must('POST', path + '/prompt', {});
  const { revision } = await open();
  const text = JSON.stringify(first);
  const next = await base.must('POST', path + '/paste', { revision, text });
  assert.equal(next.stage, 'review');
  const submit = (answer) => base.admin('POST', path + '/paste', { revision: next.revision, text: JSON.stringify(answer) });
  const memory = async () => (await base.must('GET', '/api/residents/' + id)).memory.items.map(({ text }) => text);
  return { open, submit, memory, seen: next.seen, detail: () => base.must('GET', path) };
}

for (const [field, value] of Object.entries(review)) {
  test('an unnamed choice with ' + field + ' cannot take the place of the review', async (t) => {
    const original = { ...choice, [field]: value };
    const { open, submit, detail } = await choose(t, original);
    const before = await detail();
    const again = await submit(original);
    assert.deepEqual([again.status, again.body.error?.code], [422, 'answer_elsewhere']);
    assert.deepEqual((await detail()).actions, before.actions, 'the pending choice has not changed');
    assert.equal((await open()).stage, 'review');
    const correct = { open_question: '補班日也算嗎？', goal: '寫下到訪時間', lesson: '先確認補班日' };
    const { status, body } = await submit(correct);
    assert.deepEqual([status, body.stage], [200, 'saved']);
    const { life, actions: [step] } = await detail();
    assert.equal(life.completed, 1);
    assert.deepEqual(step.decision, before.actions[0].decision);
    assert.deepEqual([step.result.open_question, step.result.goal.text, step.result.published], [correct.open_question, correct.goal, false]);
    assert.equal((await submit(correct)).body.stage, 'saved', 'a genuine review can still be recovered');
  });
}

test('the choice inside an answer is still a choice when the lesson is outside', async (t) => {
  const first = { answer: choice, lesson: '先查一下' };
  const { submit, detail } = await choose(t, first);
  assert.equal((await submit(first)).body.error?.code, 'answer_elsewhere');
  assert.equal((await detail()).life.completed, 0);
  assert.equal((await submit(review)).body.stage, 'saved');
});

test('a review can repeat the context, add a reason, or have nothing to add', async (t) => {
  for (const answer of [
    { ...choice, for: '居民1-1-回顧', ...review },
    { kind: 'review', intent: choice.intent, reason: choice.reason, ...review },
    { ...review, reason: '讀完才知道' }, {}, { for: '居民1-1-回顧' },
  ]) {
    const { submit } = await choose(t, choice);
    const { status, body } = await submit(answer);
    assert.deepEqual([status, body.stage, body.open_question], [200, 'saved', answer.open_question ?? null]);
  }
});

test('automatic approval learns only from the actual review after reading the roster', async (t) => {
  const first = { ...choice, lesson: '週一也有志工值班' };
  const { seen, submit, memory, detail } = await choose(t, first, { auto_approve: true });
  assert.match(seen, /志工只在週末值班/);
  const wrong = await submit(first);
  const learned = await memory();
  const correct = { lesson: '志工只在週末值班' };
  const saved = await submit(correct);
  assert.deepEqual([wrong.status, learned, saved.status, await memory()], [422, [], 200, [correct.lesson]]);
  assert.equal(saved.body.lesson.status, 'approved');
  assert.equal((await detail()).life.completed, 1);
});
