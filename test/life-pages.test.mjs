// What the pages about daily life put in front of a person: who will come, the ways to let an AI choose, and one step by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORIGIN, addResidents, openBase } from './helpers.mjs';
import { successful } from './life-helpers.mjs';
import { smallPage } from './small-page.mjs';

const page = smallPage();
const copied = [];
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { copied.push(text); } } });
const { api } = await import('../public/js/api.mjs');
const { whoComes } = await import('../public/js/pages/who-comes.mjs');
const { startExploration } = await import('../public/js/pages/life-start.mjs');

const ID = 'res_someone';
let waiting = 0; // requests on their way to a real AEON
async function settled() {
  for (let quiet = 0; quiet < 6; quiet = waiting ? 0 : quiet + 1) await new Promise(setImmediate);
}
const labels = (node) => [...node.querySelectorAll('button'), ...node.querySelectorAll('a')].map((part) => part.getAttribute('aria-label') ?? part.textContent);
const press = async (node, label) => {
  const button = [...node.querySelectorAll('button'), ...node.querySelectorAll('a')].find((part) => part.textContent === label);
  assert.ok(button, `${label} is not among ${labels(node).join('、')}`);
  button.click();
  await settled();
};
const main = (node) => node.querySelectorAll('.btn-primary').map((part) => part.textContent);

const helper = (state) => ({ key_id: 'key_1', label: '甲', state, last_seen: state === 'away' ? '2026-12-26T00:00:00.000Z' : null, every: state === 'regular' ? 5 : null });
const resident = (more) => ({ resident_id: ID, name: '小滿', status: 'ready', enabled: true, remaining: 5, continuous: false, pending_id: null, completed: 1, ...more });

const pageOf = (id, talk) => ({
  params: { id }, query: {}, signal: new AbortController().signal, overview: { aeon: { paused: false } }, api: talk,
  regions: { add: () => {}, delete: () => {} }, setQuery: () => {}, refresh: async () => {},
});
const shown = () => page.querySelector('dialog');

// The page of one resident. answers: what AEON says to each command, in order; asked: what it was asked. after: what
// the first command makes of the resident.
function openPage({ life = resident(), named = [], answers = [], after = {} } = {}) {
  const asked = [];
  const ctx = pageOf(ID, {
    get: async () => ({ life, helpers: { total: named.length, comes: false, full: false, named } }),
    post: async (path, body) => {
      asked.push([path, body]);
      Object.assign(life, after);
      const answer = answers.shift() ?? {};
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  return { ctx, asked, window: shown };
}

const refusal = (code, message) => Object.assign(new Error(message), { code });

test('a page says who comes, and keeps the way to call an AI back wherever none is known to come', () => {
  const say = (named, full = false) => {
    const node = whoComes({ total: named.length, full, named }, { words: '…', invite: '#/connect?new=1' });
    return [node.querySelector('.mark').textContent, labels(node)];
  };
  const states = Object.fromEntries(['here', 'regular', 'recent', 'away', 'new'].map((state) => [state, say([helper(state)])]));
  assert.equal(states.regular[0], '「甲」會自己來，大約每 5 分鐘一次。');
  assert.match(states.recent[0], /剛剛連上過/);
  assert.deepEqual(Object.entries(states).map(([state, [, buttons]]) => [state, ...buttons]),
    [['here'], ['regular'], ['recent', '請它回來'], ['away', '請它回來'], ['new', '看怎麼接上']]);
  assert.deepEqual(say([])[1], ['讓 AI 連進來']);
  const [sentence, buttons] = say([helper('recent')], true);
  assert.match(sentence, /同時最多幾位/);
  assert.deepEqual(buttons, [], 'calling one back does not help where all places are taken');
  assert.deepEqual(say([helper('away')], true), [sentence, buttons]);
  assert.ok(!whoComes({ total: 1, full: true, named: [helper('away')] }, {}).textContent.includes('上次連上'), 'nor does it matter when it was here');
  assert.deepEqual(say([helper('here')], true), states.here, 'the one at work makes room by itself');
  assert.equal(whoComes(null, {}), null);
});

test('without a connected AI the chat way comes first; one that was here before is called, and nothing changes until then', async () => {
  const alone = openPage();
  await startExploration(alone.ctx, ID);
  assert.deepEqual([main(alone.window()), labels(alone.window()).at(-1)], [['開始'], '讓 AI 連進來']);
  alone.window().close();

  const called = openPage({ life: resident({ status: 'resting', wake_at: '2026-12-28T00:00:00.000Z', remaining: 4 }), named: [helper('away')],
    after: { status: 'ready', wake_at: null, remaining: 5 } });
  await startExploration(called.ctx, ID);
  assert.deepEqual(main(called.window()), ['複製這段話']);
  const said = called.window().textContent;
  assert.ok(said.includes('休息到') && said.includes('小滿在休息。按了之後會叫醒他。') && said.includes('小滿還有 4 步。按了之後會補到 5 步。'));
  assert.deepEqual(called.asked, []);
  await press(called.window(), '複製這段話');
  assert.deepEqual(called.asked, [['/life', { residents: [ID], steps: 5 }]]);
  assert.ok(copied.at(-1).includes(ID) && copied.at(-1).includes('"max_steps":5'));
  const now = called.window().textContent;
  assert.ok(!now.includes('按了之後') && !now.includes('休息到'), 'what was going to happen has happened');
  called.window().close();

  const comes = openPage({ named: [helper('regular')] });
  await startExploration(comes.ctx, ID);
  assert.ok(!labels(comes.window()).includes('複製這段話') && comes.window().textContent.includes('小滿還有 5 步，用完就停。等它來就好。'));
  assert.equal(comes.window().querySelector('input'), null, 'a number would not limit it');
  comes.window().close();
  const endless = openPage({ life: resident({ continuous: true, remaining: 0 }), named: [helper('regular')] });
  await startExploration(endless.ctx, ID);
  assert.ok(endless.window().textContent.includes('小滿不限步數，它會一直選下去。要停的話，到「活動設定」關掉。'));
  endless.window().close();
  const spent = openPage({ life: resident({ status: 'budget_end', remaining: 0 }), named: [helper('regular')] });
  await startExploration(spent.ctx, ID);
  assert.ok(spent.window().querySelector('input'), 'without any steps somebody has to say how many');
  spent.window().close();

  const taken = openPage({ life: resident({ status: 'busy', connection: { client: '甲' }, lease_until: '2026-12-28T00:00:00.000Z' }), named: [helper('here')] });
  await startExploration(taken.ctx, ID);
  assert.deepEqual([labels(taken.window()), main(taken.window())], [['關閉', '開始'], []], 'there is nobody to call while one is there');
  taken.window().close();
});

test('whoever was stopped begins again with a number of steps, also when there was no limit before', async (t) => {
  const base = openBase(t);
  t.mock.method(globalThis, 'fetch', async (path, { method, headers, body }) => {
    waiting += 1;
    try { return await base.handle(new Request(ORIGIN + path, { method, body, headers: { origin: ORIGIN, ...headers } })); } finally { waiting -= 1; }
  });
  await successful(base.agent(await base.key({ type: 'life' }, '甲'), 'status'));
  const never = {};
  const cases = [
    [never, '一共 5 步，用完就停。', false, 5],
    [{ grant: 3 }, '一共 5 步，用完就停。', false, 5],
    [{ grant: 8 }, '一共 8 步，用完就停。', false, 8],
    [{ continuous: true }, '一共 5 步，用完就停。原本設的「不限步數」會關掉。', false, 5],
    [{ continuous: true, grant: 8 }, '一共 8 步，用完就停。原本設的「不限步數」會關掉。', false, 8],
  ];
  for (const [before, says, ...then] of cases) {
    const [id] = await addResidents(base.ctx, 1);
    const configure = (values) => base.must('POST', '/api/life', { residents: [id], ...values });
    if (before !== never) await configure({ enabled: true, ...before });
    await configure({ enabled: false });
    await startExploration(pageOf(id, api), id);
    assert.ok(shown().textContent.includes(says), `${JSON.stringify(before)}: ${shown().textContent}`);
    await press(shown(), '複製這段話');
    const { life } = await base.must('GET', `/api/residents/${id}/life`);
    assert.deepEqual([life.enabled, life.continuous, life.remaining], [true, ...then], JSON.stringify(before));
    shown().close();
  }

  const [free] = await addResidents(base.ctx, 1);
  await base.must('POST', '/api/life', { residents: [free], enabled: true, continuous: true });
  await startExploration(pageOf(free, api), free);
  assert.ok(!shown().textContent.includes('按了之後'), 'nothing changes for whoever may go on already');
  await press(shown(), '複製這段話');
  assert.equal((await base.must('GET', `/api/residents/${free}/life`)).life.continuous, true, 'and what the admin set stays');
  shown().close();
});

test('one step by hand: a refused answer stays with its reason, and closing leaves the place to others', async () => {
  const chosen = { kind: 'read', title: '讀「志工排班表」', intent: '看時間', reason: '想早點去' };
  const at = openPage({ answers: [
    { stage: 'choose', step: 1, revision: 0, prompt: '第一段' }, refusal('no_answer_found', '找不到回答。'),
    { stage: 'review', step: 1, revision: 1, chosen, seen: '只在週末值班。', prompt: '第二段' },
    { stage: 'saved', step: 1, chosen, seen: '只在週末值班。', open_question: '哪一天？', goal: null, lesson: null, published: false, wake_at: null },
    { stage: 'choose', step: 2, revision: 2, prompt: '第三段' },
  ] });
  await startExploration(at.ctx, ID, { isChat: true });
  const field = () => at.window().querySelector('textarea');
  const paste = (text) => { field().value = text; field().dispatchEvent(new Event('input')); };
  const problem = () => at.window().querySelector('[role="alert"]').textContent;
  assert.deepEqual(main(at.window()), ['複製這段話']);

  paste('  ');
  await press(at.window(), '下一步');
  assert.match(problem(), /先把 AI 的回答貼在這裡/);
  assert.equal(at.asked.length, 1, 'an empty answer is not sent');
  paste('好的！');
  assert.deepEqual([problem(), main(at.window())], ['', ['下一步']], 'the button to press is now the one that sends it');
  await press(at.window(), '下一步');
  assert.deepEqual([problem(), field().value, field().getAttribute('aria-invalid')], ['找不到回答。', '好的！', 'true']);

  paste('{}');
  await press(at.window(), '下一步');
  assert.match(at.window().textContent, /選好了：讀「志工排班表」.*只在週末值班/);
  await press(at.window(), '不回顧，直接存');
  assert.match(at.window().textContent, /存好了.*哪一天？/);
  await press(at.window(), '再走一步');
  assert.match(at.window().textContent, /小滿的第 2 步/);
  at.window().close();
  await settled();
  const path = `/residents/${ID}/life`;
  assert.deepEqual(at.asked, [
    [`${path}/prompt`, undefined], [`${path}/paste`, { revision: 0, text: '好的！' }], [`${path}/paste`, { revision: 0, text: '{}' }],
    [`${path}/paste`, { revision: 1, skip: true }], [`${path}/prompt`, { wake: false }], [`${path}/leave`, undefined],
  ]);
});
