// A round decided by hand: one text for each resident who waits. The answers can come back one by one or all together.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimAll, copyEach, openBase, runningWorld, world } from './helpers.mjs';

const PASS = { kind: 'pass' };
const buy = (quantity) => ({ kind: 'buy', quantity });

async function round(t, count, input) {
  const base = openBase(t);
  const { id, residents } = await runningWorld(base, count, { template: 'harbor', ...input });
  const copy = () => copyEach(base, id);
  const following = () => base.must('GET', `/api/worlds/${id}/prompt`);
  const peopleOf = ({ people }) => people.map(({ task_id, step, memory_version, profile_version }) => ({ task_id, step, memory_version, profile_version }));
  const send = (copied, answers, label) => base.admin('POST', `/api/worlds/${id}/paste`, { text: typeof answers === 'string' ? answers : JSON.stringify(answers), people: peopleOf(copied), ...(label && { ai_label: label }) });
  const logged = (kind) => base.store.list('events', { where: { world_id: id, kind }, order: 'seq' });
  return { base, id, residents, copy, following, send, logged };
}

test('the answers of a whole round can come in together, and every decision is on the record by itself', async (t) => {
  const { base, id, residents, copy, send, logged } = await round(t, 3);
  const copied = await copy();
  const { status, body } = await send(copied, { s01: buy(2), s02: PASS, s03: { ...buy(1), lesson: '早點買。' } }, '手機上的聊天 AI');
  assert.equal(status, 200);
  assert.deepEqual(body.results.map(({ name, accepted, answer }) => [name, accepted, answer.kind]), [['居民1', true, 'buy'], ['居民2', true, 'pass'], ['居民3', true, 'buy']]);
  assert.equal(body.results[2].lesson.status, 'pending');
  const now = await world(base, id);
  assert.deepEqual([now.round, now.round_status, now.state.accounts.s01.balance], [2, 'collecting', 980]);
  const decisions = await logged('decision');
  assert.deepEqual(decisions.map(({ data }) => [data.resident_id, data.via, data.client, data.together, Boolean(data.memory_hash)]), residents.map((resident) => [resident, 'paste', '手機上的聊天 AI', 3, true]));
  const checked = await base.must('POST', '/api/verify', await base.must('GET', `/api/worlds/${id}/export`));
  assert.deepEqual([checked.ok, checked.confirmed], [true, true]);
});

test('a text makes the AI one resident, and holds nothing that only another one knows', async (t) => {
  const { base, residents, copy, following, send } = await round(t, 3);
  await base.must('POST', `/api/residents/${residents[1]}/memory/add`, { text: '船在清晨到港。' });
  await send(await copy(), { s01: { kind: 'message', to: 's02', topic: 'help' }, s02: { kind: 'board', topic: 'ready' }, s03: { kind: 'message', to: 's01', topic: 'thanks' } });
  const { prompts: [first, second, third] } = await copy();
  assert.equal((await following()).prompt, first);
  assert.ok(second.includes('船在清晨到港。') && second.includes('私下告訴你：求助') && first.includes('私下告訴你：道謝'));
  for (const other of [first, third]) assert.ok(!other.includes('船在清晨到港。') && !other.includes('私下告訴你：求助'));
  for (const [index, prompt] of [first, second, third].entries()) {
    assert.equal(prompt.match(/你就是「(.+?)」/g).join(), `你就是「居民${index + 1}」`);
    assert.match(prompt, /你就是下面這位居民。用「我」來想/);
    assert.ok(!/扮演|替.{0,4}居民|aeon_|Bearer|agent\/v1|undefined|null|\[object/.test(prompt));
  }
});

test('a decision that cannot be used leaves only its own resident waiting', async (t) => {
  const { base, id, copy, send, logged } = await round(t, 3);
  const copied = await copy();
  const { body } = await send(copied, { s01: buy(2), s02: buy(500) });
  assert.deepEqual(body.results.map(({ accepted }) => accepted), [true, false, false]);
  assert.match(body.results[1].message, /數量.*1 到 64/);
  assert.match(body.results[2].message, /沒有寫到這一位/);
  assert.deepEqual([(await world(base, id)).round, (await logged('decision')).length], [1, 1]);
  const next = await copy();
  assert.deepEqual(next.people.map(({ seat }) => seat), ['s02', 's03']);
  // The first answer again, now complete: the one that counted already counts once.
  const again = await send(copied, { s01: buy(2), s02: PASS, s03: PASS });
  assert.deepEqual(again.body.results.map(({ accepted, replayed }) => [accepted, replayed]), [[true, true], [true, false], [true, false]]);
  assert.deepEqual([(await world(base, id)).round, (await logged('decision')).length], [2, 3]);
});

test('complete pasted decisions still await the host or manual settlement before any lesson', async (t) => {
  for (const options of [{ mode: 'manual' }, { template: 'freeform', config: { setting: '雨天的車站' } }]) {
    const { base, id, copy, send, logged } = await round(t, 2, options);
    const copied = await copy();
    for (const prompt of copied.prompts) assert.doesNotMatch(prompt, /`lesson`/);
    const { body } = await send(copied, { s01: { ...PASS, lesson: '雨天人少。' }, s02: PASS });
    assert.ok(body.results.every((row) => row.accepted));
    assert.equal(body.results[0].lesson, null);
    assert.match(body.results[0].lesson_note, /結算/);
    assert.equal((await world(base, id)).round_status, options.mode ? 'ready' : 'hosting');
    assert.deepEqual([(await logged('round_settled')).length, await base.store.count('lessons')], [0, 0]);
  }
});

test('a partially pasted round only takes new lessons when the last decisions settle together', async (t) => {
  const { base, copy, send, logged } = await round(t, 3);
  const copied = await copy();
  const first = { s01: { ...PASS, lesson: '事前推測。' } };
  const partial = await send(copied, first);
  assert.deepEqual([partial.body.results[0].accepted, partial.body.results[0].lesson], [true, null]);
  const all = { ...first, s02: { ...PASS, lesson: '先看公告。' }, s03: { ...PASS, lesson: '先確認存貨。' } };
  const done = await send(copied, all);
  assert.deepEqual(done.body.results.map(({ lesson }) => lesson?.status ?? null), [null, 'pending', 'pending']);
  const again = await send(copied, all);
  assert.deepEqual(again.body.results.map((r) => r.lesson), done.body.results.map((r) => r.lesson));
  assert.deepEqual([(await logged('round_settled')).length, await base.store.count('lessons')], [1, 2]);
});

test('an answer by names is understood, and one that decides for nobody is refused', async (t) => {
  const { copy, send, logged } = await round(t, 2);
  assert.equal((await send(await copy(), '兩位都先觀察。')).body.error.code, 'no_answer_found');
  assert.equal((await send(await copy(), { kind: 'buy', quantity: 1 })).body.error.code, 'no_answer_found');
  assert.equal((await logged('decision')).length, 0);
  const { body } = await send(await copy(), `好的！\n\`\`\`json\n${JSON.stringify({ 居民1: PASS, 居民2: buy(1) }, null, 2)}\n\`\`\``);
  assert.deepEqual(body.results.map(({ accepted }) => accepted), [true, true]);
});

test('a resident an AI is working on is left to that AI', async (t) => {
  const { base, id, residents, copy, following, send } = await round(t, 3);
  const early = await copy();
  const [{ key, taskId }] = await claimAll(base, residents.slice(0, 1), id);
  const copied = await copy();
  const { held, left, people: [next] } = await following();
  assert.deepEqual([held, left, next.seat, copied.people.map(({ seat }) => seat)], [1, 1, 's02', ['s02', 's03']]);
  const { body } = await send(early, { s01: PASS, s02: PASS, s03: PASS });
  assert.deepEqual(body.results.map(({ accepted }) => accepted), [false, true, true]);
  assert.match(body.results[0].message, /另一個 AI 處理中/);
  assert.equal((await world(base, id)).round, 1);
  assert.equal((await base.agent(key, 'act', { task_id: taskId, action: buy(1) })).status, 200);
  assert.equal((await world(base, id)).round, 2);
});

test('the record keeps the memory each resident had when the text was copied', async (t) => {
  const { base, residents, copy, send, logged } = await round(t, 2);
  const copied = await copy();
  const { memory: { version_id: later } } = await base.must('POST', `/api/residents/${residents[0]}/memory/add`, { text: '後來才知道的事。' });
  await send(copied, { s01: PASS, s02: PASS });
  const [first] = await logged('decision');
  assert.equal(first.data.memory_version, copied.people[0].memory_version);
  assert.notEqual(first.data.memory_version, later);
  const { packet } = await base.must('GET', `/api/tasks/${copied.people[0].task_id}`);
  assert.deepEqual(packet.you.memory.items, []);
});

test('a round is carried one resident after the other, and settled only when the last answer is in', async (t) => {
  const { base, id, following, send } = await round(t, 12);
  const seats = [];
  for (let left = 11; left >= 0; left -= 1) {
    assert.equal((await world(base, id)).round, 1);
    const copied = await following();
    assert.deepEqual([copied.people.length, copied.left], [1, left]);
    seats.push(copied.people[0].seat);
    assert.ok((await send(copied, buy(1))).body.results.every(({ accepted }) => accepted));
  }
  assert.equal((await world(base, id)).round, 2);
  assert.deepEqual(seats, Array.from({ length: 12 }, (_, index) => `s${String(index + 1).padStart(2, '0')}`));
});

test('with a host the same place carries each resident, then the host', async (t) => {
  const { base, id, copy, following, send, logged } = await round(t, 3, { template: 'freeform', config: { setting: '停電的車站。' } });
  await send(await copy(), { s01: { kind: 'intent', do: '找手電筒。', say: '有人在嗎？' }, s02: { kind: 'intent', do: '敲敲門。', say: '小聲點。', to: 's01' }, s03: PASS });
  const host = await following();
  assert.deepEqual([host.kind, host.people.length], ['host', 1]);
  assert.match(host.prompt, /你是這個世界的主持人/);
  const { body } = await send(host, { public: '燈亮了。' });
  assert.deepEqual([body.results[0].accepted, body.results[0].done], [true, true]);
  assert.equal((await world(base, id)).round, 2);
  assert.equal((await logged('ruling'))[0].data.ruling.public, '燈亮了。');
  const { prompts } = await copy();
  assert.deepEqual(prompts.map((part) => part.includes('居民1（`s01`）說：有人在嗎？')), [true, true, true]);
  assert.deepEqual(prompts.map((part) => part.includes('小聲點。')), [true, true, false]);
});

test('everybody can do the shopping at the same time, in two answers', async (t) => {
  const { base, id, copy, send, logged } = await round(t, 3, { template: 'procurement' });
  const look = { steps: [{ kind: 'catalog', category: 'cloud' }] };
  const rest = { steps: [{ kind: 'quote', offer_id: 'cloud-a', quantity: 1 }, { kind: 'commit', quote_id: 'last', confirm: true }, { kind: 'finish', note: '買到了。' }], lesson: '先看型錄。' };
  const first = await copy();
  assert.ok(first.prompts.every((prompt) => !prompt.includes('cloud-a')));
  const looked = await send(first, { s01: { ...look, lesson: '太早' }, s02: look, s03: look });
  assert.deepEqual(looked.body.results.map(({ accepted, done, steps }) => [accepted, done, steps.length]), [[true, false, 1], [true, false, 1], [true, false, 1]]);
  assert.deepEqual([looked.body.results[0].lesson, /還沒做完/.test(looked.body.results[0].lesson_note)], [null, true]);
  const again = await send(first, { s01: look, s02: look, s03: look });
  assert.deepEqual(again.body.results.map(({ replayed }) => replayed), [true, true, true]);
  const { body } = await send(await copy(), { s01: rest, s02: rest, s03: { steps: [{ kind: 'finish', note: '太貴。' }] } });
  assert.deepEqual(body.results.map(({ done, lesson }) => [done, lesson?.status ?? null]), [[true, 'pending'], [true, 'pending'], [true, null]]);
  assert.equal((await world(base, id)).status, 'finished');
  assert.deepEqual((await logged('step')).map(({ data }) => data.together), Array(10).fill(3));
  assert.equal((await base.must('POST', '/api/verify', await base.must('GET', `/api/worlds/${id}/export`))).confirmed, true);
});

test('a round sent again after a lost reply is told as it was the first time, for everybody in it', async (t) => {
  const { base, copy, send } = await round(t, 2, { template: 'procurement' });
  const answers = {
    s01: { steps: [{ kind: 'quote', offer_id: 'cloud-a', quantity: 1 }, { kind: 'commit', quote_id: 'last', confirm: true }, { kind: 'finish', note: '買到了。' }], lesson: '先問價錢。' },
    s02: { steps: [{ kind: 'commit', quote_id: 'q-9', confirm: true }, { kind: 'finish', note: '不買。' }] },
  };
  const copied = await copy();
  const first = (await send(copied, answers)).body.results;
  assert.match(first[1].message, /^商店沒有接受第 1 步：找不到這個編號，請先看型錄或重新問價錢。後面 1 步沒有做/);
  const again = (await send(copied, answers)).body.results;
  const BEFORE = '這份回答之前就收下了。';
  assert.deepEqual(again, [{ ...first[0], replayed: true, message: `${BEFORE}這件任務做完了。` }, { ...first[1], replayed: true, message: BEFORE + first[1].message }]);
  assert.deepEqual([first[0].lesson.status, first[1].refused, await base.store.count('lessons')], ['pending', true, 1]);
});

test('nobody waits, nothing to carry; and an answer reaches only tasks of its own world', async (t) => {
  const { base, id, copy, following } = await round(t, 2);
  const { people } = await copy();
  const other = await runningWorld(base, 2, { template: 'harbor' });
  const strangers = people.map(({ task_id }) => ({ task_id }));
  assert.equal((await base.admin('POST', `/api/worlds/${other.id}/paste`, { text: '{"s01":{"kind":"pass"},"s02":{"kind":"pass"}}', people: strangers })).status, 404);
  assert.equal((await base.admin('POST', `/api/worlds/${other.id}/paste`, { text: '{"kind":"pass"}', people: strangers.slice(0, 1) })).status, 404);
  assert.equal((await base.admin('POST', `/api/worlds/${id}/paste`, { text: '{}', people: [] })).status, 422);
  await base.must('POST', `/api/worlds/${id}/finish`);
  const { people: nobody, prompt } = await following();
  assert.deepEqual([nobody, prompt], [[], null]);
});
