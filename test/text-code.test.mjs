// Every text for a chat AI has a short name, and the answer repeats it. So an answer is never taken for one to another
// text, whatever changed meanwhile and whatever page it comes back on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase, runningWorld, world } from './helpers.mjs';

const nameOf = ({ prompt }) => prompt.match(/"for": ?"([a-z0-9-]+)"/)[1];
const texts = ({ packet }) => packet.you.memory.items.map(({ text }) => text);

async function assignment(base, resident) {
  const { task } = await base.must('POST', '/api/tasks', { title: '想名字', brief: '想三個攤位名稱。', ...(resident && { resident_id: resident }) });
  return task.id;
}

const copy = (base, id) => base.must('GET', `/api/tasks/${id}/prompt`);
const send = (base, id, body) => base.admin('POST', `/api/tasks/${id}/paste`, body);

// What a page that was opened again knows: the numbers of the text it shows now.
const newest = ({ step, memory_version, profile_version }) => ({ step, memory_version, profile_version });

test('an answer is kept with the text it names, also on a page that shows a newer one', async (t) => {
  const base = openBase(t);
  const [resident] = await addResidents(base.ctx, 1, { persona: '保守' });
  const id = await assignment(base, resident);
  const old = await copy(base, id);
  await base.must('POST', `/api/residents/${resident}/memory/add`, { text: '新決定' });
  await base.must('PATCH', `/api/residents/${resident}`, { persona: '積極' });
  const now = await copy(base, id);
  assert.notEqual(nameOf(now), nameOf(old));
  assert.ok(now.prompt.includes('新決定') && !old.prompt.includes('新決定'));

  const { body } = await send(base, id, { text: JSON.stringify({ for: nameOf(old), summary: '三個名字' }), ...newest(now) });
  assert.deepEqual([body.accepted, body.answer], [true, { summary: '三個名字' }]);
  const detail = await base.must('GET', `/api/tasks/${id}`);
  assert.deepEqual([texts(detail), detail.packet.you.persona, detail.task.memory_version, detail.task.profile_version], [[], '保守', old.memory_version, old.profile_version]);
});

test('a step whose reply got lost is not made again by a page that already shows the next one', async (t) => {
  const base = openBase(t);
  const { id: worldId } = await runningWorld(base, 1, { template: 'procurement', config: { max_steps: 2 } });
  const { id } = await base.store.get('tasks', { world_id: worldId });
  const text = JSON.stringify({ for: nameOf(await copy(base, id)), steps: [{ kind: 'catalog' }] });
  assert.equal((await send(base, id, { text })).body.replayed, false);
  const now = await copy(base, id);
  assert.equal(now.step, 2);
  const { body } = await send(base, id, { text, ...newest(now) });
  assert.deepEqual([body.replayed, body.done, body.steps.map(({ step }) => step)], [true, false, [1]]);
  assert.equal((await base.store.get('tasks', { id })).result.steps.length, 1);
  // Another answer to the first text does not count for the second.
  const other = await send(base, id, { text: JSON.stringify({ for: nameOf({ prompt: text }), steps: [{ kind: 'orders' }] }), ...newest(now) });
  assert.equal(other.body.error.code, 'step_conflict');
  assert.match(other.body.error.message, /這是第 1 步的回答，那一步已經收過別的回答了。現在輪到第 2 步/);
});

test('an answer that names no text is asked about once there was another text', async (t) => {
  const base = openBase(t);
  const { id: worldId } = await runningWorld(base, 1, { template: 'procurement' });
  const { id } = await base.store.get('tasks', { world_id: worldId });
  const look = '{"kind":"catalog"}';
  await base.must('POST', `/api/tasks/${id}/paste`, { text: look });
  const refusal = async (text) => (await send(base, id, { text })).body.error;
  const same = await refusal(look);
  assert.deepEqual([same.code, /和剛才收下的一樣.+不用再交/.test(same.message)], ['which_copy', true]);
  const other = await refusal('{"kind":"orders"}');
  assert.deepEqual([other.code, /已經換成下一步的了。這份回答是照現在這段文字寫的嗎？/.test(other.message)], ['which_copy', true]);
  assert.equal((await base.store.get('tasks', { id })).result.steps.length, 1);
  const latest = { text: look, ...newest(await copy(base, id)) };
  assert.equal((await send(base, id, latest)).body.error?.code, 'which_copy');
  // Once the person has said so, it counts, even when it is the same as before.
  assert.deepEqual((await send(base, id, { ...latest, written_from: 'now' })).body.steps.map(({ step }) => step), [2]);
});

test('a resident who changed after the task was opened is asked about as well', async (t) => {
  for (const change of [
    (base, id) => base.must('POST', `/api/residents/${id}/memory/add`, { text: '新決定' }),
    (base, id) => base.must('PATCH', `/api/residents/${id}`, { persona: '積極' }),
  ]) {
    const base = openBase(t);
    const [resident] = await addResidents(base.ctx, 1);
    const id = await assignment(base, resident);
    const opened = await copy(base, id);
    await change(base, resident);
    const { body: { error } } = await send(base, id, { text: '三個名字' });
    assert.deepEqual([error.code, /^任務開出之後，「居民1」的個性或記憶改過/.test(error.message), error.ways], ['which_copy', true, ['now', 'before']]);
    assert.equal((await base.store.get('tasks', { id })).status, 'open');
    const kept = async () => { const { memory_version, profile_version } = await base.store.get('tasks', { id }); return { step: null, memory_version, profile_version }; };
    assert.equal((await send(base, id, { text: '三個名字', written_from: 'before' })).status, 200);
    assert.deepEqual(await kept(), newest(opened));

    const other = await assignment(base, resident);
    assert.equal((await send(base, other, { text: '三個名字' })).status, 200, 'this one was opened after the change');
  }
});


test('fresh numbers from another copy are only a hint for an unnamed report', async (t) => {
  const base = openBase(t);
  const [resident] = await addResidents(base.ctx, 1);
  const id = await assignment(base, resident);
  const change = (text) => base.must('POST', `/api/residents/${resident}/memory/add`, { text });
  await change('第二份');
  const middle = await copy(base, id);
  await change('第三份');
  const last = await copy(base, id);
  const text = '第一份的回答';
  for (const fields of [newest(last), newest(middle), { step: 1 }, { memory_version: last.memory_version }, { profile_version: last.profile_version }]) {
    const reply = await send(base, id, { text, ...fields });
    assert.deepEqual([reply.status, reply.body.error?.code], [409, 'which_copy']);
    assert.equal((await base.store.get('tasks', { id })).status, 'open');
  }
  const named = JSON.stringify({ for: nameOf(middle), summary: '第二份的回答' });
  assert.equal((await send(base, id, { text: named, ...newest(last) })).status, 200);
  assert.deepEqual(texts(await base.must('GET', `/api/tasks/${id}`)), ['第二份']);
});

test('the profile can change and change back before an answer is pasted', async (t) => {
  const base = openBase(t);
  const [resident] = await addResidents(base.ctx, 1, { persona: '保守' });
  const id = await assignment(base, resident);
  await base.must('PATCH', `/api/residents/${resident}`, { persona: '積極' });
  const middle = await copy(base, id);
  await base.must('PATCH', `/api/residents/${resident}`, { persona: '保守' });
  const fields = newest(await copy(base, id));
  assert.equal((await send(base, id, { text: '積極的時候寫的。', ...fields })).body.error?.code, 'which_copy');
  const text = JSON.stringify({ for: nameOf(middle), summary: '出海吧。' });
  assert.equal((await send(base, id, { text, ...fields })).status, 200);
  assert.equal((await base.must('GET', `/api/tasks/${id}`)).packet.you.persona, '積極');
});

test('an older unnamed shop answer can also be mistaken for a new step', async (t) => {
  const base = openBase(t);
  const { id: worldId } = await runningWorld(base, 1, { template: 'procurement' });
  const { id } = await base.store.get('tasks', { world_id: worldId });
  const give = async (kind) => send(base, id, { text: JSON.stringify({ kind }), ...newest(await copy(base, id)) });
  for (const kind of ['catalog', 'orders']) assert.equal((await give(kind)).status, 200);
  const { error } = (await give('catalog')).body;
  assert.equal(error?.code, 'which_copy');
  assert.match(error.message, /之前有一步/);
  assert.equal((await base.store.get('tasks', { id })).result.steps.length, 2);
});

// ---- A list that takes the place of a memory ----

const LIST = [{ text: '雨天', kind: 'lesson', importance: 5 }];
const listed = (more) => JSON.stringify({ summary: '整理', memory_items: LIST, ...more });

// A resident with one memory, a task to tidy it, its first text, and what somebody else then changed.
async function tidying(t, change) {
  const base = openBase(t);
  const [resident] = await addResidents(base.ctx, 1);
  const people = `/api/residents/${resident}`;
  const edit = (kind, body) => base.must('POST', `${people}/memory/${kind}`, body);
  await edit('add', { text: '雨天' });
  const { items: [line] } = (await base.must('GET', people)).memory;
  const id = await assignment(base, resident);
  const opened = await copy(base, id);
  await change({ edit, line, resident, base });
  return { base, id, opened, tidy: async () => (await base.must('GET', `/api/tasks/${id}`)).tidy };
}

// A lesson from another task is a change of the memory like any other.
async function learn({ base, resident }) {
  const { lesson } = (await send(base, await assignment(base, resident), { text: '{"summary":"好了","lesson":"新心得"}' })).body;
  await base.must('POST', `/api/lessons/${lesson.id}/review`, { decision: 'approve' });
}

const SHOWS = [
  ['a lesson', learn, ({ later }) => later.map(({ text }) => text), ['新心得']],
  ['other words', ({ edit, line }) => edit('change', { id: line.id, text: '晴天' }), ({ conflicts }) => conflicts.map(({ now }) => now.text), ['晴天']],
  ['another kind', ({ edit, line }) => edit('change', { id: line.id, kind: 'fact', importance: 10 }), ({ conflicts }) => conflicts.map(({ now }) => now.importance), [10]],
  ['taken out', ({ edit, line }) => edit('remove', { id: line.id }), ({ conflicts }) => conflicts.map(({ now }) => now), [null]],
];

// Which text it was made from nobody can know for sure, and a page only knows which one was copied last. So everything
// that was changed since the task was opened is shown before the list is used.
test('a list without a name counts as made from the oldest text, whatever the page had copied last', async (t) => {
  const pages = [async () => ({}), async (base, id) => newest(await copy(base, id)), async (base, id) => {
    const between = newest(await copy(base, id));
    await base.must('POST', `/api/residents/${(await base.store.get('tasks', { id })).resident_id}/memory/add`, { text: '最後才加的事' });
    return between;
  }];
  for (const [what, change, found, expected] of SHOWS) for (const page of pages) {
    const { base, id, opened, tidy } = await tidying(t, change);
    assert.equal((await send(base, id, { text: listed(), ...await page(base, id) })).status, 200);
    const plan = await tidy();
    const isListed = (item) => item?.text !== '最後才加的事';
    assert.deepEqual([(await base.store.get('tasks', { id })).memory_version, found({ ...plan, later: plan.later.filter(isListed) })], [opened.memory_version, expected], what);
  }
});

test('a list that names its text needs no question, and shows what was changed since', async (t) => {
  for (const [what, change, found, expected] of SHOWS) {
    const { base, id, opened, tidy } = await tidying(t, change);
    const { status } = await send(base, id, { text: listed({ for: nameOf(opened) }), ...newest(await copy(base, id)) });
    assert.deepEqual([status, found(await tidy())], [200, expected], what);
  }
});

test('a client that says that a list is made from the text of now is believed', async (t) => {
  const said = await tidying(t, learn);
  assert.equal((await send(said.base, said.id, { text: listed(), ...newest(await copy(said.base, said.id)), written_from: 'now' })).status, 200);
  assert.deepEqual((await said.tidy()).later, [], 'the AI had read it, and left it out');

  const untouched = await tidying(t, () => {});
  assert.equal((await send(untouched.base, untouched.id, { text: listed() })).status, 200);
  const character = await tidying(t, ({ base, resident }) => base.must('PATCH', `/api/residents/${resident}`, { persona: '積極' }));
  assert.equal((await send(character.base, character.id, { text: listed(), ...newest(await copy(character.base, character.id)) })).status, 200, 'the list has nothing to do with the character');
});

test('after a backup was put back, a memory with the same number is not taken for the one the AI had read', async (t) => {
  const base = openBase(t);
  const [resident] = await addResidents(base.ctx, 1);
  const people = `/api/residents/${resident}`;
  const id = await assignment(base, resident);
  const backup = await base.must('GET', '/api/aeon/export');
  await base.must('POST', `${people}/memory/add`, { text: '雨天' });
  const old = await copy(base, id);
  await base.must('POST', '/api/aeon/import', { backup, replace: true });
  await base.must('POST', `${people}/memory/add`, { text: '晴天', kind: 'fact', importance: 10 });
  const now = await copy(base, id);
  assert.equal(nameOf(old).split('-')[1], nameOf(now).split('-')[1], 'both are the second version');
  const { body: { error } } = await send(base, id, { text: listed({ for: nameOf(old) }), ...newest(now) });
  assert.equal(error.code, 'copy_again');
  assert.equal((await send(base, id, { text: listed({ for: nameOf(now) }) })).status, 200);
});

test('a name that leaves out its step does not make one answer count as two steps', async (t) => {
  const base = openBase(t);
  const { id: worldId } = await runningWorld(base, 1, { template: 'procurement' });
  const { id } = await base.store.get('tasks', { world_id: worldId });
  const copied = await copy(base, id);
  const [task, , ...rest] = nameOf(copied).split('-');
  const text = JSON.stringify({ for: [task, ...rest].join('-'), kind: 'catalog' });
  assert.equal((await send(base, id, { text, ...newest(copied) })).body.replayed, false);
  assert.equal((await send(base, id, { text, ...newest(copied) })).body.replayed, true);
  assert.equal((await send(base, id, { text })).body.error.code, 'which_copy', 'a page that knows nothing asks');
  assert.equal((await base.store.get('tasks', { id })).result.steps.length, 1);
});

test('steps for which there was no room are no reason to deny those that were taken', async (t) => {
  const base = openBase(t);
  const { id: worldId } = await runningWorld(base, 1, { template: 'procurement', config: { max_steps: 2 } });
  const { id } = await base.store.get('tasks', { world_id: worldId });
  const text = JSON.stringify({ for: nameOf(await copy(base, id)), steps: [{ kind: 'catalog' }, { kind: 'orders' }, { kind: 'catalog' }] });
  const first = (await send(base, id, { text })).body;
  assert.deepEqual([first.steps.length, first.done], [2, true]);
  const again = await send(base, id, { text });
  assert.deepEqual([again.status, again.body.replayed, again.body.done, again.body.steps], [200, true, true, first.steps]);
  const other = await send(base, id, { text: text.replace('orders', 'catalog') });
  assert.equal(other.body.error.code, 'already_submitted');
});

test('an answer to another task is noticed', async (t) => {
  const base = openBase(t);
  const [resident] = await addResidents(base.ctx, 1);
  const [one, two] = [await assignment(base, resident), await assignment(base)];
  const text = JSON.stringify({ for: nameOf(await copy(base, one)), summary: '三個名字' });
  const { body: { error } } = await send(base, two, { text });
  assert.deepEqual([error.code, error.message], ['answer_elsewhere', '這是另一件任務的回答，沒有收下。請貼這件任務的回答。']);
  assert.equal((await base.store.get('tasks', { id: two })).status, 'open');
  assert.equal((await send(base, one, { text })).status, 200);
});

test('a name an AI wrote a little differently is still read, and a made up one is refused', async (t) => {
  const base = openBase(t);
  const { id: worldId } = await runningWorld(base, 1, { template: 'procurement' });
  const { id } = await base.store.get('tasks', { world_id: worldId });
  const name = nameOf(await copy(base, id));
  const [task, step, number, memory, profile] = name.split('-');
  assert.deepEqual([step, number, memory.length, profile.length], ['1', '1', 4, 4]);
  const answers = [
    { for: ` ${name.toUpperCase().replaceAll('-', '–')} `, kind: 'catalog' },
    { steps: [{ for: name, kind: 'catalog' }] },
    { for: name, action: { kind: 'catalog' } },
  ];
  for (const [index, answer] of answers.entries()) {
    const { body } = await send(base, id, { text: JSON.stringify(answer) });
    assert.deepEqual([body.accepted, body.replayed, body.steps.length], [true, index > 0, 1], JSON.stringify(answer));
  }
  const refusal = async (named) => (await send(base, id, { text: JSON.stringify({ for: named, kind: 'orders' }), step: 2 })).body.error?.code;
  assert.equal(await refusal([task, 2, 9, memory, profile].join('-')), 'copy_again');
  assert.equal(await refusal([task, 2, number, 'zzzz', profile].join('-')), 'copy_again');
  assert.equal(await refusal([task, 2, number, memory, 'ffff'].join('-')), 'copy_again');
  assert.equal(await refusal([task, 7, number, memory, profile].join('-')), 'step_conflict');
  // What is no name of a text at all says nothing, so the number that came along counts.
  assert.equal(await refusal('居民1的回答'), undefined);
});

// ---- A whole round ----

async function market(t, count) {
  const base = openBase(t);
  const { id } = await runningWorld(base, count, { template: 'harbor' });
  const copyRound = () => base.must('GET', `/api/worlds/${id}/prompt`);
  const names = ({ prompt }) => [...prompt.matchAll(/"(s\d+)":{"for":"([a-z0-9-]+)"/g)].map(([, seat, name]) => [seat, name]);
  const answerTo = (copied, action) => JSON.stringify(Object.fromEntries(names(copied).map(([seat, name]) => [seat, { for: name, ...action }])));
  const sendRound = (text, { people }) => base.admin('POST', `/api/worlds/${id}/paste`, { text, people: people.map(({ task_id }) => ({ task_id })) });
  return { base, id, copyRound, names, answerTo, sendRound };
}

test('an answer to an earlier round is told as received, and never decides the next one', async (t) => {
  const { base, id, copyRound, names, answerTo, sendRound } = await market(t, 3);
  const first = await copyRound();
  assert.deepEqual(names(first).map(([seat]) => seat), ['s01', 's02', 's03']);
  const text = answerTo(first, { kind: 'buy', quantity: 1 });
  assert.equal((await sendRound(text, first)).body.results.every(({ accepted, replayed }) => accepted && !replayed), true);
  const second = await copyRound();
  const { body } = await sendRound(text, second);
  assert.deepEqual(body.results.map(({ accepted, replayed, round, message }) => [accepted, replayed, round, message]), Array(3).fill([true, true, 1, '這是第 1 回合的回答，之前就收下了。']));
  assert.deepEqual([(await world(base, id)).round, await base.store.count('events', { world_id: id, kind: 'decision' })], [2, 3]);

  // One that comes after the round was settled without it says so, and leaves the others alone.
  await base.must('POST', `/api/worlds/${id}/settle`, { force: true });
  await base.must('POST', `/api/worlds/${id}/open-round`);
  const third = await copyRound();
  const late = await sendRound(answerTo(second, { kind: 'pass' }), third);
  assert.deepEqual(late.body.results.map(({ accepted, message }) => [accepted, message]), Array(3).fill([false, '這是第 2 回合的回答。那一回合已經結算，所以沒有收下。']));
  assert.equal((await world(base, id)).round, 3);
});

test('a round is asked about as a whole, before anything of it counts', async (t) => {
  const { base, id, copyRound, sendRound } = await market(t, 2);
  const first = await copyRound();
  base.clock.minutes(3);
  await base.must('POST', `/api/residents/${first.people[1].resident_id}/memory/add`, { text: '船在清晨到港。' });
  const text = '{"s01":{"kind":"buy","quantity":1},"s02":{"kind":"pass"}}';
  const { body: { error } } = await sendRound(text, first);
  assert.deepEqual([error.code, /^任務開出之後，「居民2」/.test(error.message)], ['which_copy', true]);
  assert.equal(await base.store.count('events', { world_id: id, kind: 'decision' }), 0);
  const people = (await copyRound()).people.map(({ task_id, ...copied }) => ({ task_id, ...newest(copied) }));
  const path = `/api/worlds/${id}/paste`;
  assert.equal((await base.admin('POST', path, { text, people })).body.error?.code, 'which_copy');
  assert.equal(await base.store.count('events', { world_id: id, kind: 'decision' }), 0);
  assert.equal((await base.must('POST', path, { text, people, written_from: 'now' })).results.length, 2);
  assert.equal((await world(base, id)).round, 2);
});
