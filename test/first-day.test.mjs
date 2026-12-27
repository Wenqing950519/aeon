// The first day of somebody who was told nothing: only what the pages offer is pressed, and every page has to lead on to
// the next one. What an AI writes is taken from the example in the text it gets.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameOf, openApp } from './whole-app.mjs';

const { base, all, open, press, settled } = await openApp();

const main = () => all('main')[0].textContent;
const front = () => all('dialog').at(-1);

function write(name, value) {
  const field = front().querySelector(`[name="${name}"]`);
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

async function send() {
  front().querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settled();
}

const examplesIn = (text) => [...text.matchAll(/`(\{"for".*\})`/g)].map(([, example]) => JSON.parse(example));

const steps = () => all('.cover-steps li').map((step) => [step.querySelector('.cover-step').textContent, step.classes.includes('is-done'), step.getAttribute('aria-current')]);

test('an empty daily home opens the list importer in one click', async () => {
  await open('#/overview');
  const [link] = all('.life-cover .btn-primary');
  assert.equal(nameOf(link), '匯入居民');
  await open(link.getAttribute('href'));
  assert.ok(front().querySelector('textarea[name="text"]'));
  front().close();
  await settled();
});

test('three steps lead somebody new from an empty AEON to a first choice', async () => {
  await open('#/overview');
  assert.match(main(), /第一次來？三步就看得到結果/);
  assert.deepEqual(steps(), [['1', false, 'step'], ['2', false, null], ['3', false, null]]);

  await press('加一位居民');
  write('name', '小雨');
  await send();
  assert.match(main(), /小雨.*還沒有經歷/, 'the page of the new resident is open');

  await open('#/overview');
  assert.deepEqual(steps(), [['✓', true, null], ['2', false, 'step'], ['3', false, null]]);
  assert.match(main(), /讓 AI 幫小雨選一件事/);
  await press('開始');
  assert.match(front().textContent, /用聊天 AI 貼一次.*讓 AI 直接連進來/);
  await press('開始');

  const [reading] = examplesIn(front().querySelector('pre').textContent);
  await press('複製這段話');
  write('answer', `好的，這是我的決定：\n\n${JSON.stringify({ ...reading, intent: '弄清楚那班船去哪裡' })}`);
  await press('下一步');
  assert.match(front().textContent, /選好了：讀「碼頭候船處」.*弄清楚那班船去哪裡.*看到什麼/);

  const [review] = examplesIn(front().querySelector('pre').textContent);
  write('answer', JSON.stringify({ ...review, open_question: '那班船什麼時候回來？', lesson: '沒寫在板子上的船要用問的。' }));
  await press('存起來');
  assert.match(front().textContent, /存好了.*那班船什麼時候回來？.*心得寫了一條，等你審核。/);
  await press('完成');
  assert.match(main(), /走過 1 步.*他還想弄清楚.*那班船什麼時候回來？.*碼頭候船處/, 'what he chose is on his page');

  await open('#/overview');
  assert.deepEqual(steps(), [], 'the first steps are done');
  assert.match(all('.life-cover')[0].textContent, /小雨.*碼頭候船處.*那班船什麼時候回來？/);
});

test('what the resident learned waits for a yes, and is then remembered as an experience', async () => {
  await open('#/lessons');
  assert.match(main(), /沒寫在板子上的船要用問的。/);
  assert.match(main(), /用聊天 AI 貼一次/, 'who wrote it');
  await press('同意');
  const { residents: [{ id }] } = await base.must('GET', '/api/residents');
  await open(`#/residents/${id}?tab=memory`);
  assert.match(main(), /沒寫在板子上的船要用問的。/);
  assert.match(main(), /經驗/);
});

test('whether the past matters can be asked from the lab as soon as there is a past', async () => {
  const { residents: [{ id }] } = await base.must('GET', '/api/residents');
  await open('#/lab');
  await press('比較有沒有過去的經驗');
  assert.equal(globalThis.location.hash, `#/residents/${id}?tab=lab`, 'with one resident there is nobody to choose from');
  await base.must('POST', '/api/residents', { name: '阿寧' });
  await base.must('POST', '/api/residents', { name: '春美' });
  await base.must('POST', `/api/residents/${id}/memory/reset`, {});
  await open('#/lab');
  await press('比較有沒有過去的經驗');
  assert.match(main(), /小雨/, 'he has done something, even if he remembers nothing');
});

test('a world where nobody will come says so, and the way to let an AI in ends with one that works there', async () => {
  const { residents } = await base.must('GET', '/api/residents');
  const { world: { id } } = await base.must('POST', '/api/worlds', { name: '河口市集', template: 'harbor', residents: residents.map((resident) => resident.id), max_rounds: 2 });
  await base.must('POST', `/api/worlds/${id}/start`, {});
  await open(`#/worlds/${id}`);
  assert.match(main(), /現在沒有 AI 會來做。/);
  const [way] = all('main .who-comes a').filter((link) => nameOf(link) === '讓 AI 連進來');
  await open(way.getAttribute('href'));
  assert.ok(front(), 'the form is open, for this world');
  write('label', '小陳的 AI');
  await send();
  const code = /一次性代碼：([\w-]+)/.exec(front().textContent)[1];
  const { body: { key } } = await base.agent(null, 'connect', { code, client: 'tool' });
  const { body: { task } } = await base.agent(key, 'next');
  assert.ok(task);
  await open(`#/worlds/${id}`);
  assert.match(main(), /「小陳的 AI」正在做/);
  await base.agent(key, 'act', { task_id: task.id, action: { kind: 'pass' }, next: true });
  await open('#/connect');
  assert.match(main(), /小陳的 AI/);
});
