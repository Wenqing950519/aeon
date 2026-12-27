// 用聊天 AI 貼一次 as the page does it, against a real AEON: the text that was copied, the answer that comes back, and a
// page that was closed meanwhile.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { ORIGIN, addResidents, openBase, runningWorld } from './helpers.mjs';
import { smallPage } from './small-page.mjs';

smallPage();
const { api } = await import('../public/js/api.mjs');
const { pastePanel } = await import('../public/js/pages/task-paste.mjs');

// The button rests while an answer is on its way.
const settled = async (button) => { do await setTimeout(2); while (button.disabled); };

// A browser that keeps what it is told, and forgets it when it is another one.
function browser() {
  const kept = new Map();
  globalThis.localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
}

function desk(t) {
  const base = openBase(t);
  const replies = { areLost: false };
  t.mock.method(globalThis, 'fetch', async (path, { method, headers, body }) => {
    const answer = await base.handle(new Request(ORIGIN + path, { method, headers: { origin: ORIGIN, ...headers }, body }));
    if (method === 'POST') {
      await replies.delay?.();
      if (replies.areLost) throw new TypeError('the line went dead');
    }
    return answer;
  });
  browser();

  // The page of one task, as it is right after it was opened.
  async function open(id) {
    const { task } = await api.get(`/tasks/${id}`);
    const panel = pastePanel({ api, refresh: async () => {} }, task);
    panel.update({ open: true, ...(task.status === 'open' && await api.get(`/tasks/${id}/prompt`)) });
    const [form] = panel.node.querySelectorAll('form');
    const send = form.querySelector('button[type="submit"]');
    return {
      copy: () => panel.node.querySelector('pre').dispatchEvent(new Event('copy')),
      async refresh() { panel.update({ open: true, ...await api.get(`/tasks/${id}/prompt`) }); },
      async paste(text) { form.elements.text.value = text; form.requestSubmit(); await settled(send); },
      async press(label) { form.querySelectorAll('button').find((node) => node.textContent === label).click(); await settled(send); },
      problem: () => form.querySelector('.field-error').textContent,
      choices: () => form.querySelector('.paste-choices'),
      close: () => panel.update({ open: false }),
      visible: () => !panel.node.hidden,
      came: () => panel.learned.textContent,
      field: form.elements.text,
    };
  }
  const steps = async (id) => (await base.must('GET', `/api/tasks/${id}`)).task.result?.steps?.length ?? 0;
  return { base, open, replies, steps };
}

const LOOK = '{"kind":"catalog"}';

async function shopping(base, config = { max_steps: 2 }) {
  const { id } = await runningWorld(base, 1, { template: 'procurement', config });
  return (await base.store.get('tasks', { world_id: id })).id;
}


// The copy shown last is not necessarily the one whose answer was brought back.
for (const route of ['same page', 'reopened', 'another device', 'another administrator']) {
  test(`an unnamed report waits for its source after a change (${route})`, async (t) => {
    const { base, open } = desk(t);
    const [resident] = await addResidents(base.ctx, 1, { persona: '保守' });
    const { task: { id } } = await base.must('POST', '/api/tasks', { resident_id: resident, title: '調查', brief: '說明做法。' });
    const first = await open(id);
    first.copy();
    await base.must('POST', `/api/residents/${resident}/memory/add`, { text: '新決定' });
    await base.must('PATCH', `/api/residents/${resident}`, { persona: '積極' });
    if (route === 'another device' || route === 'another administrator') browser();
    const next = route === 'same page' ? first : await open(id);
    await next.refresh();
    if (route !== 'another administrator') next.copy();
    const text = '照第一份說明寫的答案';
    await next.paste(text);
    assert.match(next.problem(), /這份回答是照哪一段文字寫的？/);
    assert.equal(next.field.value, text);
    assert.equal((await base.store.get('tasks', { id })).status, 'open');
    await next.press('照任務剛開出時的內容寫的，交回');
    const { packet, task } = await base.must('GET', `/api/tasks/${id}`);
    assert.deepEqual([task.status, task.result.report.content, packet.you.persona, packet.you.memory.items], ['done', text, '保守', []]);
  });
}

test('a second copy after a lost receipt does not spend the last step without confirmation', async (t) => {
  const { base, open, replies, steps } = desk(t);
  for (const short of [false, true]) {
    const id = await shopping(base);
    const first = await open(id);
    first.copy();
    const { prompt } = await base.must('GET', `/api/tasks/${id}/prompt`);
    const named = prompt.match(/"for": ?"([a-z0-9-]+)"/)[1].replace('-1-', '-');
    const text = short ? JSON.stringify({ for: named, kind: 'catalog' }) : LOOK;
    replies.areLost = true;
    await first.paste(text);
    replies.areLost = false;
    assert.equal(await steps(id), 1);
    const next = await open(id);
    next.copy();
    await next.paste(text);
    assert.deepEqual([await steps(id), next.field.value], [1, text]);
    assert.match(next.problem(), /和剛才收下的一樣/);
    await next.press('照上面這段文字寫的，交回');
    assert.deepEqual([await steps(id), next.field.value], [2, '']);
  }
});

test('an answer whose receipt got lost is not a second step, though the page was closed and opened again', async (t) => {
  const { base, open, replies, steps } = desk(t);
  const id = await shopping(base);
  const page = await open(id);
  page.copy();
  replies.areLost = true;
  await page.paste(LOOK);
  assert.match(page.problem(), /^連不上紀元/);
  assert.deepEqual([page.field.value, await steps(id)], [LOOK, 1]);

  replies.areLost = false;
  const later = await open(id);
  await later.paste(LOOK);
  assert.deepEqual([later.problem(), later.field.value, await steps(id)], ['', '', 1]);
  assert.match(later.came(), /這份回答之前就收下了。/);
});

test('the record shows the memory of the text that was copied, though the page was closed and opened again', async (t) => {
  const { base, open } = desk(t);
  const [resident] = await addResidents(base.ctx, 1);
  const { task: { id } } = await base.must('POST', '/api/tasks', { title: '想名字', brief: '想三個攤位名稱。', resident_id: resident });
  (await open(id)).copy();
  await base.must('POST', `/api/residents/${resident}/memory/add`, { text: '新決定' });
  await (await open(id)).paste('三個名字');
  const { packet, task } = await base.must('GET', `/api/tasks/${id}`);
  assert.deepEqual([task.status, packet.you.memory.items], ['done', []]);
});

test('where nobody knows which text was copied, the person is asked, and says so with one button', async (t) => {
  const { base, open, steps } = desk(t);
  const id = await shopping(base, {});
  const page = await open(id);
  page.copy();
  await page.paste(LOOK);
  browser(); // Another computer, or one that keeps nothing.
  const other = await open(id);
  await other.paste(LOOK);
  assert.match(other.problem(), /^這份回答和剛才收下的一樣。如果是同一份，不用再交/);
  assert.equal(await steps(id), 1);
  other.field.value = '{"kind":"orders"}';
  other.field.dispatchEvent(new Event('input'));
  assert.deepEqual([other.problem(), other.choices().children.length], ['', 0]);
  await other.paste('{"kind":"orders"}');
  assert.match(other.problem(), /^上面的文字已經換成下一步的了。/);
  assert.deepEqual(other.choices().children.map((node) => node.textContent), ['照上面這段文字寫的，交回']);
  await other.press('照上面這段文字寫的，交回');
  assert.deepEqual([other.problem(), await steps(id)], ['', 2]);
});

// What somebody else changed since the text was copied, and what the list then has to show beside it.
const CHANGES = [
  ['new', ({ add }) => add('新心得'), ['雨天', '新心得']],
  ['words', ({ change }) => change({ text: '晴天' }), ['晴天']],
  ['weight', ({ change }) => change({ kind: 'fact', importance: 10 }), ['雨天']],
];

test('a tidied list whose text nobody knows never undoes what others changed, and nobody has to say which text it was', async (t) => {
  const { base, open } = desk(t);
  for (const [what, edit, expected] of CHANGES) {
    const [resident] = await addResidents(base.ctx, 1);
    const people = `/api/residents/${resident}`;
    const add = (text) => base.must('POST', `${people}/memory/add`, { text });
    const memory = async () => (await base.must('GET', people)).memory.items;
    await add('雨天');
    const { task: { id } } = await base.must('POST', '/api/tasks', { title: '整理記憶', brief: '把記憶整理好。', resident_id: resident });
    (await open(id)).copy();
    const [{ id: line }] = await memory();
    await edit({ add, change: (now) => base.must('POST', `${people}/memory/change`, { id: line, ...now }) });
    const changed = await memory();
    browser(); // A colleague, on another computer.
    const page = await open(id);
    page.copy();
    await page.paste('好的，整理好了：\n{"summary":"整理","memory_items":[{"text":"雨天","kind":"lesson","importance":5}]}');
    await page.press('只交回這一份');
    assert.deepEqual([page.problem(), page.field.value], ['', '']);
    const detail = await base.must('GET', `/api/tasks/${id}`);
    const { tidy } = detail;
    const { packetPanel } = await import('../public/js/pages/task-packet.mjs');
    const panel = packetPanel({ query: {} }, detail);
    assert.doesNotMatch(panel.textContent, /AI 收到了什麼/);
    assert.match(panel.textContent, /任務開出時/);
    assert.equal(tidy.conflicts.length + tidy.later.length, 1, what);
    await base.must('POST', `/api/tasks/${id}/review`, { decision: 'use', base: tidy.base });
    assert.deepEqual((await memory()).map(({ text }) => text), expected, what);
    if (what !== 'new') assert.deepEqual(await memory(), changed, 'the change of the colleague stays');
  }
});

test('one thing the person said about an answer is not asked again when there is another question', async (t) => {
  const { base, open } = desk(t);
  const [resident] = await addResidents(base.ctx, 1);
  const { task: { id } } = await base.must('POST', '/api/tasks', { title: '寫一段介紹', brief: '介紹自己。', resident_id: resident });
  const { memory } = (await base.must('POST', `/api/residents/${resident}/memory/add`, { text: '新心得' }));
  const page = await open(id);
  await page.paste('我先說明寫法：重複的合併，過時的刪掉。\n{"summary":"我是居民1"}\n第三段我不太確定，請再看一次。');
  await page.press('只交回這一份');
  assert.match(page.problem(), /這份回答是照哪一段文字寫的？/);
  await page.press('照上面這段文字寫的，交回');
  assert.equal(page.problem(), '');
  const kept = await base.store.get('tasks', { id });
  assert.deepEqual([kept.status, kept.result.report.summary, kept.memory_version], ['done', '我是居民1', memory.id]);
});

test('a report with an example in it is shown in both versions, each with its own button', async (t) => {
  const { base, open } = desk(t);
  const { task: { id } } = await base.must('POST', '/api/tasks', { title: '調查', brief: '提交全文' });
  const text = '實測結論：不可上線。\n以下是文件的範例：\n```json\n{"summary":"一切正常"}\n```\n實際檢查未通過。';
  const page = await open(id);
  page.copy();
  await page.paste(text);
  const versions = page.choices().children.map((node) => node.textContent);
  assert.equal(versions.length, 2);
  assert.match(versions[0], /^整段文字報告就是全部 \d+ 個字摘要：實測結論：不可上線。.*交回整段$/s);
  assert.match(versions[1], /^裡面那份回答只有摘要，沒有報告內容摘要：一切正常只交回這一份$/);
  const edited = ` \t\n${text}\n後來補做一項。\n  `;
  page.field.value = edited;
  page.field.dispatchEvent(new Event('input'));
  assert.equal(page.choices().children.length, 0);
  await page.paste(edited);
  await page.press('交回整段');
  assert.equal((await base.must('GET', `/api/tasks/${id}`)).task.result.report.content, edited);
});

test('a report receipt and a completed-task refresh keep newer text that is still being edited', async (t) => {
  const { base, open, replies } = desk(t);
  const { task: { id } } = await base.must('POST', '/api/tasks', { title: '調查', brief: '提交全文' });
  const page = await open(id);
  const first = ' \n原報告保留完整。\n ';
  const draft = '補充用的內容';
  let posted;
  const reachedServer = new Promise((resolve) => { posted = resolve; });
  let reply;
  const wait = new Promise((resolve) => { reply = resolve; });
  replies.delay = () => { posted(); return wait; };

  const pending = page.paste(first);
  await reachedServer;
  page.field.value = draft;
  page.field.dispatchEvent(new Event('input'));
  page.close();
  reply();
  await pending;

  assert.deepEqual([page.visible(), page.field.value], [true, draft]);
  assert.equal((await base.must('GET', `/api/tasks/${id}`)).task.result.report.content, first);
  await page.paste(draft);
  assert.match(page.problem(), /已經交過/);
  assert.deepEqual([page.visible(), page.field.value], [true, draft]);
});

test('what the shop did not accept is still told when the answer comes in again', async (t) => {
  const { base, open, replies } = desk(t);
  const id = await shopping(base, {});
  const page = await open(id);
  page.copy();
  replies.areLost = true;
  await page.paste('{"kind":"commit","quote_id":"q-9","confirm":true}');
  replies.areLost = false;
  await page.paste('{"kind":"commit","quote_id":"q-9","confirm":true}');
  assert.match(page.came(), /這份回答之前就收下了。商店沒有接受這一步：找不到這個編號/);
});
