import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBase } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

const PERSONA = '好奇，做事謹慎。';

async function openPage(t, resident = {}) {
  const base = openBase(t);
  const { resident: { id } } = await base.must('POST', '/api/residents', { name: '小陳', persona: PERSONA, ...resident });
  const path = `/api/residents/${id}/life`;
  const call = (step) => (body = {}) => base.must('POST', `${path}/${step}`, body);
  const refused = async (body) => (await base.admin('POST', `${path}/paste`, body)).body.error;
  return { base, id, begin: call('prompt'), paste: call('paste'), leave: call('leave'), refused, detail: () => base.must('GET', path) };
}

const read = (source, more = {}) => ({ kind: 'read', source, intent: '想知道有沒有人在', reason: '我帶了收音機過來', ...more });
const answer = (value) => `好的，這是我的選擇：\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\n希望有幫助！`;

test('a resident who has not begun can take a first step with any chat AI, without a key', async (t) => {
  const { base, begin, paste, detail } = await openPage(t);
  const first = await begin();
  assert.deepEqual([first.stage, first.step, first.revision, first.name], ['choose', 1, 0, '小陳']);
  for (const text of ['小陳', PERSONA, '`roster` 志工排班表', '回答的樣子', '繁體中文']) assert.ok(first.prompt.includes(text), text);

  const second = await paste({ text: answer(read('roster')), revision: first.revision });
  assert.deepEqual([second.stage, second.step], ['review', 1]);
  assert.equal(second.chosen.title, '讀「志工排班表」');
  assert.match(second.seen, /志工只在週末值班/);
  assert.ok(second.prompt.includes(second.seen) && second.prompt.includes('我帶了收音機過來'));

  const text = answer({ open_question: '哪一天\n有人？', goal: { action: 'set', text: '學會修收音機' }, lesson: '去之前先看排班表', mood: 'curious' });
  const saved = await paste({ text, revision: second.revision });
  assert.deepEqual([saved.stage, saved.step, saved.outcome, saved.open_question], ['saved', 1, 'ok', '哪一天 有人？']);
  assert.deepEqual([saved.goal, saved.lesson.status], [{ action: 'set', text: '學會修收音機' }, 'pending']);

  const { life, growth } = await detail();
  assert.deepEqual([life.completed, life.connection, growth.goal.text], [1, null, '學會修收音機']);
  assert.deepEqual((await base.must('GET', '/api/keys')).keys, []);
  const { entries } = await base.must('GET', '/api/activity?who=paste');
  assert.deepEqual(entries.map(({ kind }) => kind), ['life_yielded', 'life_committed', 'life_prepared', 'life_taken', 'life_configured']);
});

test('the texts are in plain Chinese and hold nothing but what the resident may know', async (t) => {
  const { base, begin, paste } = await openPage(t);
  await base.must('POST', '/api/residents', { name: '阿福', persona: '不該出現的個性' });
  const first = await begin();
  const second = await paste({ text: answer(read('roster')), revision: 0 });
  for (const { prompt } of [first, second]) {
    assert.doesNotMatch(prompt, /阿福|不該出現|aeon_|res_|run_id|resident_id|generation|revision|action_id|version|undefined|null|NaN|\[object/);
    assert.doesNotMatch(prompt.replace(/`[^`]*`/g, '').replace('JSON', ''), /[A-Za-z]{4,}/, 'no English beside the names of the fields');
  }
  assert.doesNotMatch(first.prompt, /志工只在週末值班/, 'what a source says is only shown once it was chosen');
});

test('someone who writes in another language keeps doing so', async (t) => {
  const { begin } = await openPage(t, { name: 'Ana', persona: 'Curiosa y paciente.' });
  assert.match((await begin()).prompt, /用這位居民的個性所用的語言寫/);
});

test('an answer that cannot be used says what to ask the AI for, and costs nothing', async (t) => {
  const { begin, refused, detail } = await openPage(t);
  await begin();
  const cases = [
    ['我想去看排班表。', 'no_answer_found', /JSON/],
    [answer({ kind: 'fly', intent: 'a', reason: 'b' }), 'invalid_input', /看不出選了哪一件事/],
    [answer(read('secret')), 'invalid_input', /選的資料.*不在清單裡/],
    [answer({ kind: 'read', source: 'roster', reason: 'b' }), 'invalid_input', /想做什麼.*必須填寫/],
    [answer(read('roster', { reason: '長'.repeat(241) })), 'invalid_input', /原因.*240/],
    [answer(read('roster')).slice(0, -40), 'answer_unreadable', /少了一部分/],
    [`${answer(read('roster'))}${answer(read('radio'))}`, 'many_answers', /不只一個答案/],
    ['', 'invalid_input', /必須填寫/],
  ];
  for (const [text, code, message] of cases) {
    const error = await refused({ text, revision: 0 });
    assert.deepEqual([error.code, message.test(error.message)], [code, true], `${text}: ${error.message}`);
  }
  const { life } = await detail();
  assert.deepEqual([life.revision, life.completed, life.last_claim_at], [0, 0, undefined], 'nothing was begun for an answer that cannot be used');
});

test('the wrong text on the clipboard is noticed instead of being taken for an answer', async (t) => {
  const { base, begin, paste, refused, detail } = await openPage(t);
  const { resident: { id: friend } } = await base.must('POST', '/api/residents', { name: '阿福' });
  const first = await begin();
  const other = await base.must('POST', `/api/residents/${friend}/life/prompt`, {});
  assert.deepEqual([first, other].map(({ prompt }) => /`for`：照抄 `(.+?)`/.exec(prompt)[1]), ['小陳-1-選擇', '阿福-1-選擇']);
  const expect = async (text, revision, code, message) => {
    const error = await refused({ text, revision });
    assert.equal(error?.code, code, text.slice(0, 60));
    assert.match(error.message, message);
  };
  await expect(first.prompt, 0, 'prompt_pasted', /剛才複製給 AI 的那段話.*只複製 AI 的回答/);
  await expect(answer(read('roster', { for: '阿福-1-選擇' })), 0, 'answer_elsewhere', /這是「阿福」的回答，現在要的是「小陳」的。/);
  assert.equal((await detail()).life.revision, 0);

  const choice = answer(read('roster', { for: ' 小陳 -1- 選擇' }));
  const second = await paste({ text: choice, revision: 0 });
  assert.match(second.prompt, /`for`：照抄 `小陳-1-回顧`/);
  await expect(second.prompt, 1, 'prompt_pasted', /只複製 AI 的回答/);
  await expect(choice, 1, 'answer_elsewhere', /^這是上一步的回答，請貼最新的那一則。$/);
  assert.equal((await paste({ text: answer({ for: '小陳-1-回顧' }), revision: 1 })).open_question, null, 'nothing to add is an answer too');

  const { revision } = await begin();
  await expect(choice, revision, 'answer_elsewhere', /^這是上一步的回答/);
  assert.equal((await paste({ text: answer(read('radio', { for: '第二題' })), revision })).stage, 'review', 'a name nobody gave is no reason to refuse');
});

test('the title of a source does as well as its short name, and extra fields do no harm', async (t) => {
  const { begin, paste } = await openPage(t);
  await begin();
  const { chosen } = await paste({ text: JSON.stringify(read('志工排班表', { mood: 'curious', confidence: 3, post: '' })), revision: 0 });
  assert.equal(chosen.title, '讀「志工排班表」');
});

test('closing the page in between loses nothing', async (t) => {
  const { begin, paste, leave, detail } = await openPage(t);
  const first = await begin();
  await leave();
  const again = await begin();
  assert.deepEqual([again.prompt, again.revision], [first.prompt, first.revision], 'the text the person already carried away still counts');
  await paste({ text: answer(read('radio')), revision: 0 });
  await leave();
  assert.ok((await detail()).life.pending_id);
  const later = await begin();
  assert.deepEqual([later.stage, later.chosen.title], ['review', '讀「送修的收音機」']);
  assert.doesNotMatch(later.prompt, /`goal`/, 'a step that was taken up again no longer sets a goal');
  const saved = await paste({ revision: later.revision, skip: true });
  assert.deepEqual([saved.stage, saved.outcome, saved.open_question], ['saved', 'ok', null]);
});

test('a page that comes back from the background goes on where it was, unless somebody else did', async (t) => {
  const { base, id, begin, paste, leave, refused } = await openPage(t);
  await begin();
  await leave();
  const { revision } = await paste({ text: answer(read('radio')), revision: 0 });
  await leave();
  assert.equal((await paste({ text: answer({ open_question: '誰會修？' }), revision })).open_question, '誰會修？');

  await base.must('POST', '/api/life', { residents: [id], enabled: true, grant: 5 });
  await begin();
  const later = await paste({ text: answer(read('roster')), revision: 2 });
  await leave();
  const other = connection(base, await base.key({ type: 'life', resident_id: id }), 'other', { resident_id: id });
  await successful(other.next());
  assert.equal((await refused({ revision: later.revision, skip: true })).code, 'life_stale');
});

test('an answer whose reply got lost is not a second answer', async (t) => {
  const { begin, paste, detail } = await openPage(t);
  await begin();
  const choice = { text: answer(read('roster')), revision: 0 };
  const taken = await paste(choice);
  assert.deepEqual(await paste(choice), taken);
  const look = { text: answer({ open_question: '哪一天有人？' }), revision: taken.revision };
  const saved = await paste(look);
  assert.deepEqual(await paste(look), saved);
  const { revision } = await begin();
  const rest = { text: answer({ kind: 'rest', minutes: 90, intent: '等市集開門', reason: '現在去也看不到什麼' }), revision };
  assert.deepEqual(await paste(rest), await paste(rest));
  assert.equal((await detail()).life.completed, 2);
});

test('the answer of the step before is not taken for a look back', async (t) => {
  const { begin, paste, refused, detail } = await openPage(t);
  await begin();
  const choice = answer(read('roster'));
  const { revision } = await paste({ text: choice, revision: 0 });
  const again = await refused({ text: choice, revision });
  assert.deepEqual([again.code, again.message], ['answer_elsewhere', '這是上一步的回答，請貼最新的那一則。']);
  const none = await refused({ text: answer({ mood: 'curious' }), revision });
  assert.deepEqual([none.code, /沒有回顧的內容/.test(none.message)], ['no_review_found', true]);
  assert.deepEqual([(await detail()).life.completed, Boolean((await detail()).life.pending_id)], [0, true]);
  assert.equal((await paste({ text: '{}', revision })).stage, 'saved', 'the AI may have nothing to add');
});

test('an answer that comes too late says that it was not taken', async (t) => {
  const { begin, paste, refused, detail } = await openPage(t);
  await begin();
  const { revision } = await paste({ text: answer(read('roster')), revision: 0 });
  const chosen = await refused({ text: answer(read('radio')), revision: 0 });
  assert.deepEqual([chosen.code, chosen.message], ['answer_too_late', '這一步已經選好了，剛才貼的回答沒有收下。']);
  await paste({ revision, skip: true });
  const saved = await refused({ text: answer({ open_question: '哪一天有人？' }), revision });
  assert.deepEqual([saved.code, saved.message], ['answer_too_late', '這一步已經存好了，剛才貼的回答沒有收下。']);
  assert.equal((await paste({ revision, skip: true })).stage, 'saved', 'to skip says nothing that could get lost');
  const { actions: [step] } = await detail();
  assert.deepEqual([step.decision.source, step.result.open_question], ['roster', '']);
});

// Steps and the switch are limits for connected AIs. A person who carries an answer over brings that one step along.
test('choosing by hand leaves connected AIs exactly the steps they had', async (t) => {
  const { base, id, begin, paste, detail } = await openPage(t);
  const other = connection(base, await base.key({ type: 'life', resident_id: id }), 'other', { resident_id: id });
  const standing = async () => {
    const { life } = await detail();
    return [life.enabled, life.remaining, (await other.next()).body.status];
  };
  const step = async (source) => {
    const { revision } = await begin();
    const { revision: second } = await paste({ text: answer(read(source)), revision });
    assert.equal((await paste({ revision: second, skip: true })).stage, 'saved');
  };
  const written = async () => (await base.must('GET', '/api/activity')).entries.length;
  const before = [await standing(), await written()];
  assert.deepEqual(before[0], [false, 0, 'no_match']);
  await begin();
  assert.deepEqual([await standing(), await written()], before, 'opening the page changes nothing');
  await step('roster');
  assert.deepEqual(await standing(), [false, 0, 'closed'], 'a first step by hand does not let anybody else in');

  const set = (input) => base.must('POST', '/api/life', { residents: [id], ...input });
  await set({ enabled: true });
  await step('radio');
  assert.deepEqual(await standing(), [true, 0, 'budget_end'], 'used up stays used up');
  await set({ grant: 3 });
  await step('ferry');
  const { life } = await detail();
  assert.deepEqual([life.enabled, life.remaining, life.completed], [true, 3, 3]);
  await set({ enabled: false });
  await step('pier');
  assert.deepEqual(await standing(), [false, 3, 'closed'], 'switched off stays switched off');

  const restored = openBase(t);
  await restored.must('POST', '/api/aeon/import', { backup: await base.must('GET', '/api/aeon/export') });
  assert.equal((await restored.must('GET', `/api/residents/${id}/life`)).life.completed, 4);
});

test('a person may take longer than an AI, unless somebody else went on from there', async (t) => {
  const { base, id, begin, paste, refused } = await openPage(t);
  await base.must('POST', '/api/life', { residents: [id], enabled: true, grant: 5 });
  await begin();
  base.clock.minutes(600);
  const second = await paste({ text: answer(read('roster')), revision: 0 });
  assert.equal(second.stage, 'review');
  base.clock.minutes(600);
  assert.equal((await paste({ revision: second.revision, skip: true })).stage, 'saved');

  const third = await begin();
  base.clock.minutes(600);
  const other = connection(base, await base.key({ type: 'life', resident_id: id }), 'other', { resident_id: id });
  const packet = await successful(other.next());
  const busy = await begin();
  assert.deepEqual([busy.stage, busy.client], ['busy', 'other']);
  const { code, message } = await refused({ text: answer(read('radio')), revision: third.revision });
  assert.deepEqual([code, /重新開始/.test(message)], ['life_stale', true]);
  await other.read(packet, 'elsewhere', 'radio');
});

test('somebody who rests is only woken on purpose, and choosing to rest needs no second answer', async (t) => {
  const { base, begin, paste, detail } = await openPage(t);
  await begin();
  const saved = await paste({ text: answer({ kind: 'rest', minutes: 90, intent: '等市集開門', reason: '現在去也看不到什麼' }), revision: 0 });
  assert.deepEqual([saved.stage, saved.chosen.title, Boolean(saved.wake_at)], ['saved', '休息', true]);
  const resting = await begin();
  assert.deepEqual([resting.stage, resting.until], ['resting', saved.wake_at]);
  assert.equal((await begin({ wake: true })).stage, 'choose');
  assert.equal((await detail()).life.wake_at, null);
  await paste({ text: answer({ kind: 'reflect', intent: '想清楚', reason: '線索太多' }), revision: 2 });
  base.clock.minutes(1);
  assert.equal((await begin()).stage, 'review');
});

test('a step only a reader of web pages could finish can be let go', async (t) => {
  const { base, id, begin, paste } = await openPage(t);
  await base.must('POST', '/api/life', { residents: [id], enabled: true, grant: 3, web_sources: ['https://library.example.com/hours'] });
  const other = connection(base, await base.key({ type: 'life_web', resident_id: id }), 'web', { resident_id: id, capabilities: ['offline', 'web'] });
  const packet = await successful(other.next());
  await successful(other.prepare(packet, 'page', 'https://library.example.com/hours', { kind: 'web' }));
  base.clock.minutes(600);
  const stuck = await begin();
  assert.equal(stuck.stage, 'stuck');
  const saved = await paste({ revision: stuck.revision, give_up: true });
  assert.deepEqual([saved.stage, saved.outcome], ['saved', 'unknown']);
  assert.equal((await begin()).stage, 'choose');
});

test('a leaf on the notice board can be followed by its code, and read again after a restore', async (t) => {
  const { base, id, begin, paste } = await openPage(t);
  const { resident: { id: friend } } = await base.must('POST', '/api/residents', { name: '小林' });
  await base.must('POST', '/api/life', { residents: [id, friend], enabled: true, social: true, grant: 3 });
  const other = connection(base, await base.key({ type: 'life', resident_id: friend }), 'friend', { resident_id: friend });
  await other.read(await successful(other.next()), 'share', 'radio', { publish: true });

  const { prompt } = await begin();
  const [, code] = /`(\w+)` 小林分享了「送修的收音機」/.exec(prompt);
  assert.ok(prompt.includes(`"post":"${code}"`), 'the example shows how to use it');
  assert.equal((await paste({ text: answer(read('studio', { post: code })), revision: 0 })).chosen.title, '讀「教室收費表」');
  await paste({ text: answer({ publish: true, open_question: '保養課什麼時候開？' }), revision: 1 });
  await begin();

  const restored = openBase(t);
  await restored.must('POST', '/api/aeon/import', { backup: await base.must('GET', '/api/aeon/export') });
  const { life, actions } = await restored.must('GET', `/api/residents/${id}/life`);
  assert.deepEqual([life.completed, actions[0].result.published], [1, true]);
});

test('following a leaf means the one the AI saw, whatever was put up since', async (t) => {
  const { base, id, begin, paste, refused, detail } = await openPage(t);
  const friends = [];
  for (const name of ['小林', '小周']) friends.push((await base.must('POST', '/api/residents', { name })).resident.id);
  const [first, second] = friends;
  await base.must('POST', '/api/life', { residents: [id, ...friends], enabled: true, social: true, grant: 3 });
  const share = async (friend) => {
    const ai = connection(base, await base.key({ type: 'life', resident_id: friend }), `ai-${friend}`, { resident_id: friend });
    await ai.read(await successful(ai.next()), 'share', 'radio', { publish: true });
    base.clock.minutes(1);
  };
  await share(first);
  const { prompt } = await begin();
  const [, code] = /`(\w+)` 小林分享了/.exec(prompt);
  await share(second);
  for (const post of [1, '1', 'nobody', code.slice(0, 3)]) {
    const error = await refused({ text: answer(read('studio', { post })), revision: 0 });
    assert.deepEqual([error.code, /可能已經不在留言板上/.test(error.message)], ['post_gone', true], String(post));
  }
  const { revision } = await paste({ text: answer(read('studio', { post: code.toUpperCase() })), revision: 0 });
  await paste({ revision, skip: true });
  const { growth, actions: [step] } = await detail();
  assert.deepEqual([step.decision.peer, growth.relationships.map(({ name, followed }) => [name, followed])], [first, [['小林', 1]]]);

  const later = await begin();
  await base.must('POST', '/api/life', { residents: [first], social: false });
  assert.equal((await refused({ text: answer(read('studio', { post: code })), revision: later.revision })).code, 'post_gone');
});

test('a paused AEON and a retired resident take no steps', async (t) => {
  const { base, id } = await openPage(t);
  const start = async () => (await base.admin('POST', `/api/residents/${id}/life/prompt`, {})).body.error.code;
  await base.must('POST', '/api/aeon/pause', { reason: '休息' });
  assert.equal(await start(), 'aeon_paused');
  await base.must('POST', '/api/aeon/resume');
  await base.must('POST', `/api/residents/${id}/retire`);
  assert.equal(await start(), 'resident_retired');
});
