// 連線: what the list, the window of a connection and the ways to plug an AI in say, and where the keyboard is meanwhile.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRecipes } from '../src/recipes.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';
import { smallPage } from './small-page.mjs';

const page = smallPage();
const { createRegion, createRegions } = await import('../public/js/live.mjs');
const { fill } = await import('../public/js/ui.mjs');
const { default: connections } = await import('../public/js/pages/connect.mjs');
const { openConnection } = await import('../public/js/pages/connect-detail.mjs');
const { openInvite } = await import('../public/js/pages/connect-invite.mjs');
const { showWayIn } = await import('../public/js/pages/connect-recipes.mjs');

const DAY = 86_400_000;
const at = (days) => new Date(Date.now() + days * DAY).toISOString();
const key = (status, more) => ({
  id: `key_${status}`, label: `${status} 的那條`, hint: 'abcd', client_hint: null, status, code_until: null, scope: { type: 'all', world_name: null, resident_name: null },
  created_at: at(-9), expires_at: at(21), revoked_at: null, last_seen: null, last_client: null, last_model: null, tasks_done: 0, ...more,
});
const LIFE = { scope: { type: 'life', world_name: null, resident_name: null }, step_limit: 3, steps_used: 3, life_recent: [] };
const recipesFor = (options) => buildRecipes({ origin: 'https://aeon.example.com', scope: { type: 'all' }, visit: 'visit_1', ...options });

// Until everything that was asked is answered and drawn, and what the drawing asked for in turn.
let waiting = 0;
const counted = (ask) => async (...request) => {
  waiting += 1;
  try { return await ask(...request); } finally { waiting -= 1; }
};
async function settled() { for (let quiet = 0; quiet < 12; quiet = waiting ? 0 : quiet + 1) await new Promise(setImmediate); }

// The page as somebody sees it who opens it, with whatever answers its questions.
async function open(get, post) {
  const regions = createRegions();
  const ctx = {
    query: {}, refresh: () => regions.refresh(), api: { get: counted(get), post: post && counted(post) }, signal: new AbortController().signal,
    live(options) { const region = createRegion(options); regions.add(region); region.refresh(); return region.node; },
  };
  fill(page.body, connections.render(ctx));
  await regions.refresh();
  return { ctx, regions };
}

// The same with the answers of a real AEON.
const openWith = (base, sent = []) => open((path) => base.must('GET', `/api${path}`), async (path, body = {}) => {
  sent.push(body);
  const { status, body: answer } = await base.admin('POST', `/api${path}`, body);
  if (status !== 200) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
  return answer;
});

// The same with made-up answers. They can be changed; the page takes them with the next refresh.
async function visit(keys, recipes = []) {
  const asked = [];
  const answers = { '/keys': { keys }, '/recipes': { recipes }, '/overview': { counts: { residents: 1 } }, '/tasks': { tasks: [] } };
  return { answers, asked, ...await open(async (path) => { asked.push(path); return structuredClone(answers[path]); }) };
}

const offered = (dialog) => dialog.querySelector('footer').querySelectorAll('.btn').map((button) => button.textContent);
const rows = () => page.querySelectorAll('tr.is-link').map((row) => row.children.map((cell) => cell.textContent));
const windows = () => page.querySelectorAll('dialog').map((dialog) => dialog.getAttribute('aria-label'));
const find = (name) => (page.querySelectorAll('dialog').at(-1) ?? page.body).querySelectorAll('button').find((button) => button.textContent === name);
async function press(name) { find(name).click(); await settled(); }
const filter = (name) => page.querySelectorAll('button').find((button) => button.textContent.startsWith(name));

test('the list says in what state each connection is, and keeps those apart that no AI can use any more', async () => {
  const states = ['waiting', 'late', 'active', 'spent', 'expired', 'revoked'];
  const more = { active: { last_seen: at(-1) }, spent: { ...LIFE, last_seen: at(-1) }, expired: { expires_at: at(-1) }, revoked: { revoked_at: at(-1) } };
  await visit(states.map((status) => key(status, more[status])));
  const said = () => rows().map(([name, , status]) => [name.split(' ')[0], status]);
  const title = () => page.querySelector('.connect-list').querySelector('h2').textContent;
  assert.deepEqual([title(), ...said()], ['可以連進來的 AI', ['waiting', '還沒接上'], ['late', '代碼過期了'], ['active', '接上了']]);
  assert.deepEqual([filter('還能用').textContent, filter('已失效').textContent], ['還能用 3', '已失效 3']);
  filter('已失效').click();
  assert.deepEqual([title(), ...said()], ['已經連不進來的 AI', ['spent', '次數用完了'], ['expired', '已過期'], ['revoked', '已收回']]);
  filter('還能用').click();
});

test('the keyboard stays on the filter that was pressed, and on the row when something about it changes', async () => {
  const { answers, regions } = await visit([key('active', { last_seen: at(-1) }), key('waiting'), key('revoked')]);
  filter('已失效').click();
  assert.equal(page.activeElement, filter('已失效'));
  filter('還能用').click();
  assert.equal(page.activeElement, filter('還能用'));
  answers['/keys'].keys.push(key('late'));
  await regions.refresh();
  assert.equal(page.activeElement, filter('還能用 3'), 'also when its number changes');

  page.querySelectorAll('tr.is-link')[0].focus();
  answers['/keys'].keys[0].tasks_done = 1;
  answers['/keys'].keys.unshift(key('waiting', { id: 'key_new' }));
  await regions.refresh();
  assert.equal(page.activeElement, page.querySelectorAll('tr.is-link')[1]);
  assert.match(page.activeElement.textContent, /^active 的那條.*1 件任務/);
});

test('the window of a connection offers what helps in its state', async () => {
  const { ctx } = await visit([]);
  const helps = async (one) => {
    await openConnection(ctx, one);
    const buttons = offered(page.querySelector('dialog'));
    page.querySelector('dialog [aria-label="關閉"]').click();
    return buttons;
  };
  assert.deepEqual(await helps(key('waiting')), ['收回', '重新拿代碼']);
  assert.deepEqual(await helps(key('late')), ['收回', '重新拿代碼']);
  assert.deepEqual(await helps(key('active', { ...LIFE, steps_used: 2, last_seen: at(-1) })), ['收回', '重新拿代碼', '請它回來']);
  assert.deepEqual(await helps(key('spent', LIFE)), ['收回', '再建立一條']);
  assert.deepEqual(await helps(key('expired')), ['再建立一條']);
  assert.deepEqual(await helps(key('revoked')), ['再建立一條']);
});

test('whoever thinks better of a new code is back where they were, and the AI that uses the connection never notices', async (t) => {
  const base = openBase(t);
  const made = await base.must('POST', '/api/keys', { label: '書房的電腦', scope: { type: 'all' } });
  const isIn = async (secret) => (await base.agent(secret, 'status')).status === 200;
  assert.ok(await isIn(made.secret));
  const { ctx } = await openWith(base);
  await openConnection(ctx, (await base.must('GET', '/api/keys')).keys[0]);
  await press('重新拿代碼');
  assert.deepEqual(windows(), ['書房的電腦', '要替「書房的電腦」重新拿代碼嗎？']);
  await press('取消');
  assert.deepEqual([windows(), page.activeElement, page.querySelector('.toast')], [['書房的電腦'], find('重新拿代碼'), null]);
  assert.ok(await isIn(made.secret));

  await press('重新拿代碼');
  await press('重新拿代碼');
  assert.deepEqual(windows(), ['接上「書房的電腦」']);
  assert.ok(!await isIn(made.secret));
  await press('完成');
});

test('whoever made a connection with the keyboard is back at the button it began with', async (t) => {
  const base = openBase(t);
  await openWith(base);
  await press('讓 AI 連進來');
  await press('建立連線');
  assert.deepEqual(windows(), ['接上「我的 AI」']);
  await press('完成');
  assert.deepEqual([windows(), page.activeElement], [[], find('讓 AI 連進來')]);
  assert.equal((await base.must('GET', '/api/keys')).keys.length, 1);
});

test('a connection that made all its choices says the same in the list, in its window and to the AI, and how to go on', async (t) => {
  const { base, id } = await firstMorning(t);
  const made = await base.must('POST', '/api/keys', { label: '晚上的 AI', scope: { type: 'life' }, step_limit: 1 });
  const ai = connection(base, made.secret, 'one');
  const saved = await ai.read(await successful(ai.next()), 'look', 'roster');
  const { ctx } = await open((path) => base.must('GET', `/api${path}`));
  assert.deepEqual([filter('還能用').textContent, filter('已失效').textContent], ['還能用 0', '已失效 1']);
  filter('已失效').click();
  assert.deepEqual(rows().map(([name, , status]) => [name, status]), [['晚上的 AI', '次數用完了']]);
  await openConnection(ctx, (await base.must('GET', '/api/keys')).keys[0]);
  const drawer = page.querySelector('dialog');
  assert.match(drawer.textContent, /已經替居民選滿 1 次。要再請 AI 陪他們，就再建立一條。.*次數用完了.*1 次，最多 1 次/);
  const [, goOn] = offered(drawer);
  drawer.querySelector('[aria-label="關閉"]').click();
  filter('還能用').click();

  // Whatever the AI asks, and whoever is with the residents meanwhile.
  const told = {
    'the same visit goes on': (await successful(ai.next())).next_steps,
    'a new visit while its place is kept': (await successful(ai.next({ request_id: 'two' }))).next_steps,
    'it asks how things are': (await successful(base.agent(made.secret, 'status'))).next_steps,
    'it chooses without asking': (await ai.prepare(saved, 'more', 'library')).body.next_steps,
  };
  await successful(ai.yieldLife(saved));
  told['nobody is with anybody'] = (await successful(ai.next({ request_id: 'three' }))).next_steps;
  told['it asks again how things are'] = (await successful(base.agent(made.secret, 'status'))).next_steps;
  const other = connection(base, await base.key({ type: 'life' }), 'other');
  await successful(other.prepare(await successful(other.next()), 'theirs', 'library'));
  told['another AI is with everybody'] = (await successful(ai.next({ request_id: 'four' }))).next_steps;
  for (const [when, words] of Object.entries(told)) {
    assert.match(words, /Stop and tell the person\. To go on, they open this connection in AEON, under 連線, and press /, when);
    assert.ok(words.endsWith(`press ${goOn}.`), `${when}: the button is called ${goOn}`);
  }
  assert.equal((await base.store.get('lives', { resident_id: id })).completed, 1);
});

test('what was filled in for a choice that was given up is out of the way: a browser does not stop at it, and it is not sent', async (t) => {
  const base = openBase(t);
  const chosen = (await addResidents(base.ctx, 13))[4];
  const sent = [];
  const { ctx } = await openWith(base, sent);
  await openInvite(ctx, { life: true });
  const form = page.querySelector('form');
  const fields = form.elements;
  const choose = (name, value) => { fields[name].value = value; form.dispatchEvent(new Event('input')); };
  const inTheWay = () => fields.filter((field) => field.name && !field.disabled && field.closest('[hidden]')).map(({ name }) => name);
  assert.deepEqual(inTheWay(), []);
  choose('person', 'group');
  choose('amount', '999');
  assert.deepEqual([fields.amount.disabled, inTheWay()], [false, []], 'there are 13, so this cannot be sent as it stands');
  choose('person', chosen);
  assert.deepEqual(inTheWay(), []);
  await press('建立連線');
  const { request_id: _, ...request } = sent[0];
  assert.deepEqual([request, sent.length], [{ label: '我的 AI', days: 30, scope: { type: 'life', resident_id: chosen }, step_limit: 5, start: { residents: [chosen], steps: 5 } }, 1]);
  await press('完成');
});

test('the first visit goes from the title of the page to its parts, without a step left out', async () => {
  await visit([], recipesFor());
  assert.deepEqual(page.querySelectorAll('h1, h2, h3').map(({ localName }) => localName), ['h1', 'h2', 'h2', 'h2']);
});

test('every text to copy has a name of its own, and so has the part of the window that scrolls', async () => {
  const { ctx } = await visit([]);
  for (const scope of [{ type: 'all' }, { type: 'life' }]) {
    for (const origin of ['https://aeon.example.com', 'http://127.0.0.1:8800']) {
      const recipes = recipesFor({ origin, scope, key: 'the key', code: 'the code' });
      showWayIn(ctx, { key: key('waiting'), recipes });
      const dialog = page.querySelector('dialog');
      const steps = dialog.querySelector('[role="region"]');
      for (const { title } of recipes) {
        dialog.querySelectorAll('button').find((button) => button.textContent === title).click();
        const buttons = steps.querySelectorAll('.btn-small').map((button) => button.textContent);
        const texts = steps.querySelectorAll('pre').map((text) => text.getAttribute('aria-label'));
        assert.equal(steps.getAttribute('aria-label'), title);
        assert.deepEqual(buttons, texts.map((name) => `複製${name}`), title);
        assert.equal(new Set(texts).size, texts.length, `${title}: ${texts}`);
        assert.ok(texts.every((name) => name && name !== 'undefined' && name.length <= 14), `${title}: ${texts}`);
      }
      await press('完成');
    }
  }
});

test('a window that waited for an AI stops asking when it is closed, or when the AI is in', async () => {
  const { ctx, answers, regions, asked } = await visit([key('waiting')]);
  const before = regions.size;
  const questions = async () => { asked.length = 0; await regions.refresh(); await settled(); return asked.filter((path) => path === '/keys').length; };
  const usual = await questions();
  for (let count = 0; count < 3; count += 1) {
    showWayIn(ctx, { key: key('waiting'), recipes: recipesFor({ key: 'the key', code: 'the code' }) });
    assert.equal(await questions(), usual + 1);
    await press('完成');
  }
  await questions();
  assert.deepEqual([regions.size, await questions()], [before, usual]);

  showWayIn(ctx, { key: key('waiting'), recipes: recipesFor({ key: 'the key', code: 'the code' }) });
  answers['/keys'].keys[0].last_seen = at(0);
  await questions();
  assert.match(page.querySelector('.connect-live').textContent, /^接上了/);
  assert.equal(await questions(), usual);
  await press('完成');
});
