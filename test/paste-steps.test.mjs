// Shopping by way of a chat AI: one text to look around, one text with everything that follows. The rules and the record
// must be the same as when every step came alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimAll, openBase, runningWorld, world } from './helpers.mjs';

const LOOK = { kind: 'catalog', category: 'cloud' };
const ASK = { kind: 'quote', offer_id: 'cloud-a', quantity: 1 };
const BUY = { kind: 'commit', quote_id: 'last', confirm: true };
const END = { kind: 'finish', note: '在預算內買到一小時。' };

const answer = (...steps) => JSON.stringify({ steps });

async function shop(t, config = {}) {
  const base = openBase(t);
  const { id, residents } = await runningWorld(base, 1, { template: 'procurement', config });
  const { id: task } = await base.store.get('tasks', { kind: 'turn', world_id: id });
  const copy = () => base.must('GET', `/api/tasks/${task}/prompt`);
  const send = (text, step) => base.admin('POST', `/api/tasks/${task}/paste`, { text, ...(step && { step }) });
  const steps = () => base.store.list('events', { where: { world_id: id, kind: 'step' }, order: 'seq' });
  return { base, id, residents, task, copy, send, steps };
}

test('a person finishes the shopping of a resident with two texts', async (t) => {
  const { base, id, copy, send, steps } = await shop(t);
  const first = await copy();
  assert.match(first.prompt, /一次可以寫好幾步/);
  // Before the resident has looked, the text says nothing about what the shop holds.
  for (const secret of ['cloud-a', 'cloud-b', 'flight-a', 'Cobalt', '每個 13 點']) assert.ok(!first.prompt.includes(secret), secret);
  assert.match(first.prompt, /還不知道有哪些商品/);
  const looked = await send(`好的：\n\`\`\`json\n${answer(LOOK)}\n\`\`\``, first.step);
  assert.deepEqual([looked.status, looked.body.done, looked.body.steps.length], [200, false, 1]);
  assert.match(looked.body.message, /這一步已收下.+複製任務/);

  const second = await copy();
  assert.equal(second.step, 2);
  assert.match(second.prompt, /每個 13 點/);
  assert.match(second.prompt, /2 核心、4 GB 記憶體/, 'what a product is, as a connected AI sees it');
  assert.doesNotMatch(second.prompt, /還不知道有哪些商品/);
  const { body } = await send(answer(ASK, BUY, END), second.step);
  assert.deepEqual([body.done, body.refused, body.message], [true, false, '已收下這份回答。']);
  assert.deepEqual(body.steps.map(({ step, text, refused }) => [step, text, refused]), [
    [2, '問價錢：雲端電腦 1 小時（Cobalt Compute） 1 個，共 13 點，報價編號 q-1', false],
    [3, '下單：買到了，花了 13 點，預算還剩 0 點', false],
    [4, '結束：結束了', false],
  ]);
  // The record names the real quote, and says which steps were decided before anybody knew how the one before them went.
  assert.deepEqual((await steps()).map(({ data }) => [data.step, data.action.quote_id ?? data.action.kind, data.ahead ?? false, data.via]), [
    [1, 'catalog', false, 'paste'], [2, 'quote', false, 'paste'], [3, 'q-1', true, 'paste'], [4, 'finish', true, 'paste'],
  ]);
  assert.equal((await world(base, id)).status, 'finished');
});

test('steps from one answer leave the same world and the same record as steps that came one by one', async (t) => {
  const { base, id, copy, send, steps } = await shop(t);
  await send(answer(LOOK), (await copy()).step);
  await send(answer(ASK, BUY, END), (await copy()).step);

  const single = await shop(t);
  const [{ key, taskId }] = await claimAll(single.base, single.residents, single.id);
  for (const action of [LOOK, ASK, { ...BUY, quote_id: 'q-1' }, END]) assert.equal((await single.base.agent(key, 'act', { task_id: taskId, action })).status, 200);
  const told = async (list) => (await list()).map(({ data }) => [data.step, data.action, data.observation, data.done, data.state_hash]);
  assert.deepEqual(await told(steps), await told(single.steps));
  assert.deepEqual((await world(base, id)).state, (await world(single.base, single.id)).state);

  const checked = await base.must('POST', '/api/verify', await base.must('GET', `/api/worlds/${id}/export`));
  assert.deepEqual([checked.ok, checked.confirmed], [true, true]);
  const backup = await base.must('GET', '/api/aeon/export');
  await openBase(t).must('POST', '/api/aeon/import', { backup });
});

test('the first step the shop turns down ends the answer', async (t) => {
  const { base, copy, send, steps, task } = await shop(t);
  const { body } = await send(answer({ ...ASK, quantity: 2 }, BUY, END), 1);
  assert.deepEqual([body.done, body.refused, body.steps.length], [false, true, 2]);
  assert.match(body.message, /商店沒有接受第 2 步：總價超過剩下的預算。後面 1 步沒有做，因為寫的時候還不知道這件事。請再按一次/);
  assert.equal((await steps()).length, 2);
  assert.equal((await base.store.get('tasks', { id: task })).status, 'open');
  const { step, prompt } = await copy();
  assert.equal(step, 3);
  assert.match(prompt, /下單：沒有成功，總價超過剩下的預算/);
});

test('an answer with one step nobody can read is refused as a whole', async (t) => {
  const { send, steps } = await shop(t);
  const { status, body } = await send(answer(ASK, { kind: 'commit', quote_id: 'last' }, END), 1);
  assert.equal(status, 422);
  assert.match(body.error.message, /第 2 步：「下單」還少寫了：確認購買/);
  assert.equal((await steps()).length, 0);
  assert.equal((await send('{"steps":[]}', 1)).status, 422);
});

test('steps never run past the limit of a resident', async (t) => {
  const { send, steps } = await shop(t, { max_steps: 2 });
  const { body } = await send(answer(LOOK, ASK, BUY, END), 1);
  assert.deepEqual([body.done, body.steps.length], [true, 2]);
  assert.match(body.message, /步數用完了/);
  assert.equal((await steps()).length, 2);
});

test('several steps sent again after a lost reply count once', async (t) => {
  const { send, steps } = await shop(t);
  const text = answer(ASK, { ...BUY, quote_id: 'q-9' }, END);
  const first = await send(text, 1);
  assert.equal(first.body.steps.length, 2);
  const again = await send(text, 1);
  assert.deepEqual([again.body.replayed, again.body.steps, again.body.done], [true, first.body.steps, false]);
  assert.equal((await send(answer(ASK, END), 1)).body.error.code, 'step_conflict');
  assert.equal((await send(answer(BUY, END), 3)).body.done, true);
  assert.deepEqual([(await send(answer(BUY, END), 3)).body.replayed, (await steps()).length], [true, 4]);
});

// The reply that got lost is the one that said what the shop did not accept. Without it nobody knows why nothing goes on.
test('an answer sent again is told as it was the first time, with what the shop refused and why', async (t) => {
  const { send, steps } = await shop(t);
  const told = ({ body: { accepted, done, refused, observation, steps: marks, message } }) => ({ accepted, done, refused, observation, marks, message });
  const BEFORE = '這份回答之前就收下了。';
  const tries = [
    [JSON.stringify({ ...BUY, quote_id: 'q-9' }), 1, /^商店沒有接受這一步：找不到這個編號，請先看型錄或重新問價錢。請再按一次「複製任務」/],
    [answer({ ...ASK, quantity: 2 }, BUY, END), 2, /^商店沒有接受第 3 步：總價超過剩下的預算。後面 1 步沒有做/],
  ];
  for (const [text, step, why] of tries) {
    const first = told(await send(text, step));
    assert.match(first.message, why);
    const again = await send(text, step);
    assert.equal(again.body.replayed, true);
    assert.deepEqual(told(again), { ...first, message: BEFORE + first.message });
  }
  // What went well is told the same way, and an earlier answer does not send anybody back to a task that is over.
  const last = told(await send(answer(END), 4));
  assert.deepEqual(told(await send(answer(END), 4)), { ...last, message: `${BEFORE}這件任務做完了。` });
  const early = told(await send(tries[0][0], 1));
  assert.deepEqual([early.done, early.refused], [true, true]);
  assert.match(early.message, /找不到這個編號.+這件任務後來已經做完了。$/);
  assert.equal((await steps()).length, 4);
});

test('the lesson that came with an answer is told again too, and counts once', async (t) => {
  const { base, residents: [resident], send } = await shop(t);
  await base.must('PATCH', `/api/residents/${resident}`, { auto_approve: true });
  const text = withLesson('買之前先問價錢。', ASK, BUY, END);
  const first = await send(text, 1);
  const again = await send(text, 1);
  assert.deepEqual([again.body.replayed, again.body.lesson, again.body.lesson_note], [true, first.body.lesson, null]);
  assert.equal(again.body.lesson.status, 'approved');
  const other = await send(withLesson('換一句。', ASK, BUY, END), 1);
  assert.deepEqual([other.body.replayed, other.body.lesson], [true, null]);
  assert.match(other.body.lesson_note, /同一份回答再交一次，不會再多收心得/);
  assert.equal(await base.store.count('lessons'), 1);
});

test('a chat AI that writes the steps as a bare list, or only one of them, is understood', async (t) => {
  const listed = await shop(t);
  assert.equal((await listed.send(`我的回答：\n${JSON.stringify([ASK, BUY, END], null, 2)}`, 1)).body.done, true);
  const single = await shop(t);
  assert.deepEqual([(await single.send(JSON.stringify(ASK), 1)).body.steps.length, (await single.steps()).length], [1, 1]);
  const unclear = await shop(t);
  assert.equal((await unclear.send(`${JSON.stringify(ASK)} 或是 ${JSON.stringify(END)}`, 1)).body.error.code, 'many_answers');
});

test('a connected AI still sends one step at a time', async (t) => {
  const { base, residents, id } = await shop(t);
  const [{ key, taskId }] = await claimAll(base, residents, id);
  const { status, body } = await base.agent(key, 'act', { task_id: taskId, action: { steps: [ASK, BUY] } });
  assert.deepEqual([status, body.error.code], [422, 'invalid_action']);
});

// ---- Learning belongs to the end ----

const withLesson = (lesson, ...steps) => JSON.stringify({ steps, lesson });
const remembered = async (base, id) => (await base.must('GET', `/api/residents/${id}`)).memory.items.map(({ text }) => text);

test('a lesson is taken with the answer that ends the task, never with one on the way', async (t) => {
  const { base, residents: [resident], task, copy, send } = await shop(t);
  await base.must('PATCH', `/api/residents/${resident}`, { auto_approve: true });
  for (const [index, step] of [LOOK, { kind: 'orders' }, LOOK].entries()) {
    const text = withLesson(`太早寫的心得 ${index}`, step);
    const attempt = await send(text, index + 1);
    // Looking at the same catalogue twice must be an explicit choice, even with a different lesson.
    if (index === 2) {
      assert.deepEqual([attempt.status, attempt.body.error?.code], [409, 'which_copy']);
      assert.equal((await base.store.get('tasks', { id: task })).result.steps.length, 2);
      assert.equal(await base.store.count('lessons'), 0);
    }
    const body = index === 2
      ? await base.must('POST', `/api/tasks/${task}/paste`, { text, step: index + 1, written_from: 'now' })
      : attempt.body;
    assert.deepEqual([body.accepted, body.done, body.lesson], [true, false, null]);
    assert.match(body.lesson_note, /還沒做完.+做完的那一次/);
  }
  // Several steps in one answer that the shop stops are not the end either.
  const stopped = await send(withLesson('也太早了', { ...ASK, quantity: 2 }, BUY, END), 4);
  assert.deepEqual([stopped.body.done, stopped.body.lesson], [false, null]);
  assert.equal(await base.store.count('lessons'), 0);
  assert.deepEqual(await remembered(base, resident), []);

  // Whoever takes over learns nothing from it, and can write the lesson at the real end.
  const key = await base.key();
  const { body: packet } = await base.agent(key, 'next');
  assert.deepEqual([packet.task.id, packet.you.memory.items], [task, []]);
  assert.equal((await base.agent(key, 'lesson', { task_id: task, text: '連線的也太早' })).body.error.code, 'lesson_early');
  await base.agent(key, 'release');
  assert.doesNotMatch((await copy()).prompt, /太早/);
  const { body } = await send(withLesson('先看手續費再決定。', END), 6);
  assert.deepEqual([body.done, body.lesson.status, body.lesson_note], [true, 'approved', null]);
  assert.deepEqual(await remembered(base, resident), ['先看手續費再決定。']);
});

test('several steps that reach the end in one answer bring one lesson', async (t) => {
  const { base, residents: [resident], send } = await shop(t);
  await base.must('PATCH', `/api/residents/${resident}`, { auto_approve: true });
  const { body } = await send(withLesson('買之前先問價錢。', ASK, BUY, END), 1);
  assert.deepEqual([body.done, body.lesson.status], [true, 'approved']);
  assert.deepEqual(await remembered(base, resident), ['買之前先問價錢。']);
});
