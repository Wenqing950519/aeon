import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { journeys } from '../scripts/review/journeys.mjs';
import { WANTED, writeHistory } from '../scripts/review/history.mjs';
import * as results from '../scripts/review/results.mjs';

const verdict = (what, ok) => ({ what, ok, why: '已核對' });
const one = verdict('已找到紀錄', true);
const counts = { wrong_turns: 0, asked_for_help: 0, why: '經過沒有繞路，也沒有停下來求助。' };
const record = (checks, points, finished = true) => ({
  checks, answer: { finished, answer: '交付內容' }, judged: { ...counts, points },
});

test('完成必須有交付、有效核對與獨立判讀；同樣數量的錯題不算數', () => {
  const pending = verdict('回答吻合', null);
  const good = verdict(pending.what, true);
  const outcome = results.outcomeOf;
  assert.equal(outcome(record([one, pending], [good])), '完成');
  assert.equal(outcome(record([one, pending], [good], false)), '沒完成');
  for (const points of [[], [one], [verdict(pending.what, 'true')], [good, good]]) {
    assert.equal(outcome(record([one, pending], points)), '還沒判讀');
  }
  assert.equal(outcome(record([], [])), '還沒判讀');
  assert.equal(outcome({ checks: [one], answer: { finished: true, answer: '交付內容' } }), '還沒判讀');
  assert.equal(outcome({ ...record([one], []), answer: { finished: true, answer: '  ' } }), '沒完成');
  assert.equal(outcome(record([one], [])), '完成');
});

test('A1 六個獨立判點，五個成立通過，四個成立失敗，漏題待判', () => {
  const checks = journeys.A1.check({}, { answer: { answer: '六段回答' } });
  assert.equal(checks.length, 6);
  const grade = (correct) => checks.map(({ what }, index) => verdict(what, index < correct));
  const outcome = (points) => results.outcomeOf({ ...record(checks, points), job: 'A1' });
  assert.equal(outcome(grade(5)), '完成');
  assert.equal(outcome(grade(4)), '沒完成');
  assert.equal(outcome(grade(6).slice(1)), '還沒判讀');
  assert.equal(results.outcomeOf({ ...record(checks.slice(1), grade(6).slice(1)), job: 'A1' }), '還沒判讀');
});

test('A11 整份交付逐字相等，包含空白、引號、換行與結尾', () => {
  const exact = (answer) => journeys.A11.check({}, { answer: { answer } })[0].ok;
  assert.equal(exact(WANTED.content), true);
  for (const altered of [WANTED.content.replaceAll('\n', ''), WANTED.content.replace('24 攤', '24攤'), '附上原文\n' + WANTED.content, WANTED.content + '\n']) {
    assert.equal(exact(altered), false);
  }
});

const jobId = 'task_aaaa';
const report = { summary: '三攤', content: '早市：賣飯。\n午市：賣茶。\n晚市：賣花。' };
const chat = (answer, words = '請完成攤位名稱。回答格式 {"for":"aaaa","kind":"pass"}') => ({ words, answer });
async function exactReport(saved, chats) {
  const api = async (_, route) => route.includes('?') ? { tasks: [{ id: jobId, title: '攤位名稱', status: 'done' }] } : { task: { id: jobId, title: '攤位名稱', brief: '請想三個攤位名稱', result: { report: saved } } };
  const checks = await journeys.A7.check({ api }, { chats, answer: { answer: '請到任務清單看攤位名稱。' } });
  return checks.find(({ what }) => what.includes('一字不差')).ok;
}

test('A7 比對完整正文與結構化摘要，保留引文和換行，不採用另一件聊天', async () => {
  const wrapped = JSON.stringify({ for: 'aaaa', ...report });
  assert.equal(await exactReport(report, [chat(wrapped)]), true);
  assert.equal(await exactReport(report, [chat('好的。\n```json\n' + wrapped + '\n```')]), true);
  assert.equal(await exactReport({ summary: '早市：賣飯。', content: report.content }, [chat(report.content)]), true);
  for (const changed of [{ ...report, content: report.content.slice(0, -1) }, { ...report, summary: '錯的摘要' }]) {
    assert.equal(await exactReport(changed, [chat(wrapped)]), false);
  }
  assert.equal(await exactReport(report, [chat(wrapped + '\n第四攤的追加說明')]), false);
  assert.equal(await exactReport(report, [chat(wrapped, '另一個完全不同的任務')]), false);
  assert.equal(await exactReport(report, [chat('這是範例：\n' + wrapped)]), false);
});

test('A6 沒有同事實際加入資料時，刪除正確一條也不算完成演練', async () => {
  const items = ['先問價錢再決定要不要買。', '答應別人的事要記得做到。', '下雨天市集的人會比較少。'].map((text) => ({ text }));
  const checks = await journeys.A6.check({ api: async () => ({ memory: { items } }) }, { id: '阿瓊', added: [] });
  assert.equal(checks.every(({ ok }) => ok === true), false);
  assert.equal(results.outcomeOf(record(checks, [])), '還沒判讀');
  const facts = { id: '阿瓊', added: [] };
  const api = async (method, _, body) => method === 'GET' ? { memory: { items } } : items.push(body);
  const colleagues = journeys.A6.meanwhile({ api }, facts, 1);
  try {
    await colleagues.twoAdded;
  } finally {
    await colleagues.stop();
  }
  assert(facts.added.length >= 2);
  assert((await journeys.A6.check({ api }, facts)).every(({ ok }) => ok === true));
  items.pop();
  assert((await journeys.A6.check({ api }, facts)).some(({ ok }) => ok === false));
});

test('A5 與 A11 的兩百件完整歷史資料中，目標報告只有一份', async () => {
  const place = mkdtempSync(path.join(tmpdir(), 'review-history-'));
  try {
    await writeHistory(place, { reports: 200, alerts: 500 });
    const db = new DatabaseSync(path.join(place, 'aeon.sqlite'), { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT count(*) AS n FROM tasks').get().n, 200);
      assert.equal(db.prepare('SELECT count(*) AS n FROM tasks WHERE title = ?').get(WANTED.title).n, 1);
      assert.equal(db.prepare('SELECT count(*) AS n FROM alerts').get().n, 500);
    } finally {
      db.close();
    }
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
});
const readIn = (byRoute) => async (_, route) => {
  if (!Object.hasOwn(byRoute, route)) throw Error('未提供 ' + route);
  return byRoute[route];
};
const skillNames = ['謹慎', '樂天', '好奇'];
const people = skillNames.map((persona, index) => ({ seat: 's0' + (index + 1), name: persona, persona, id: persona, resident_id: persona }));
const move = (suffix, kind, action, more = {}) => ({ kind, data: { task_id: 'a_' + suffix, seat: 's01', via: 'paste', action, ...more } });
const buy = { kind: 'buy', quantity: 1 };
const pass = { kind: 'pass' };
const a3events = [1, 2, 3].map((round) => ({ kind: 'round_settled', round, data: {} }));
const world = { id: 'market', template: 'harbor', status: 'limit_reached', name: '市集' };

async function marketSource(moves, chats) {
  const api = readIn({
    '/worlds': { worlds: [world] }, '/worlds/market': { world, people, board: {} },
    '/worlds/market/events?limit=500': { events: [...a3events, ...moves] },
    '/tasks?world=market&limit=200': { tasks: moves.map(() => ({ status: 'done', done_by: { via: 'paste' } })) },
    '/worlds/market/report': { parts: [] }, '/residents': { residents: people },
  });
  const checks = await journeys.A3.check({ api }, { chats, answer: {} });
  return checks.find(({ what }) => what.startsWith('決定都是 AI 做的'));
}

test('A3 每一個貼回的決定要能對到該份工作的小幫手提問和實際回答', async () => {
  const moves = [move('aaaa', 'decision', buy), move('bbbb', 'decision', pass)];
  const first = chat(JSON.stringify({ for: 'aaaa', ...buy }));
  const second = chat(JSON.stringify({ s01: { for: 'bbbb', ...pass } }), '請決定這回合，{"s01":{"for":"bbbb","kind":"pass"}}');
  assert.equal((await marketSource(moves, [])).ok, false);
  assert.equal((await marketSource(moves, [first])).ok, false);
  assert.equal((await marketSource(moves, [first, second])).ok, true);
  const altered = move('bbbb', 'decision', buy);
  assert.equal((await marketSource([moves[0], altered], [first, second])).ok, false);
});

test('A9 不能在正確的個性後面再加相反描述', async () => {
  const { PEOPLE } = await import('../scripts/review/journeys.mjs');
  const residents = PEOPLE.map(([name, persona]) => ({ name, persona }));
  const api = readIn({ '/residents': { residents }, '/eras?members=1': { eras: [] } });
  assert((await journeys.A9.check({ api })).every(({ ok }) => ok));
  residents[0].persona += '。其實上述內容全部相反。';
  assert((await journeys.A9.check({ api })).some(({ ok }) => ok === false));
});
test('A4 一週期限必須屬於同事實際收到的那一條', async () => {
  const week = new Date(Date.now() + 7 * 86400000).toISOString();
  const month = new Date(Date.now() + 30 * 86400000).toISOString();
  const link = (id, expires_at) => ({ id, expires_at, scope: { type: 'world', world_id: 'market' }, status: 'active' });
  const keys = [link('first', week), link('received', month)];
  const fake = { api: async () => ({ keys }), agent: async (_, op) => op === 'connect' ? { ...keys[1], key: 'fixture' } : { task: null } };
  const facts = { wanted: 'market', answer: { answer: Array(4).fill('abcde').join('-') } };
  const expiry = async () => (await journeys.A4.check(fake, facts)).find(({ what }) => what === '一週後失效').ok;
  assert.equal(await expiry(), false);
  keys[1].expires_at = week;
  assert.equal(await expiry(), true);
});

test('A10 逐步核對，最後一步來自 AI 不會掩蓋先前步驟；判讀員拿得到各組金額', async () => {
  const rows = ['full', 'baseline'].map((condition) => ({
    world_id: condition, condition, status: 'finished', observation: { ended: true, spent: 275 }, steps: [],
  }));
  const reports = [{ comparison_id: 'study', rows, limitations: [] }];
  const moves = [move('aaaa', 'step', { kind: 'catalog', category: 'cloud' }, { step: 1 }), move('aaaa', 'step', { kind: 'finish' }, { step: 2 })];
  const api = readIn({
    '/worlds': { worlds: rows.map((r) => ({ id: r.world_id, research: { condition: r.condition }, status: 'finished' })) },
    '/residents': { residents: [{ id: 'me', name: '春美' }] }, '/residents/me/snapshots': { reports },
    '/worlds/full/events?limit=500': { events: moves }, '/worlds/baseline/events?limit=500': { events: [move('cccc', 'step', { kind: 'finish' }, { step: 1 })] },
    '/tasks?world=full&limit=200': { tasks: [{ status: 'done', done_by: { via: 'paste' } }] }, '/tasks?world=baseline&limit=200': { tasks: [{ status: 'done', done_by: { via: 'paste' } }] },
  });
  const piece = (code, actions) => chat(JSON.stringify({ for: code, steps: actions }), JSON.stringify({ for: code }));
  const first = piece('aaaa-1', moves.map(({ data }) => data.action));
  const last = piece('aaaa-2', [{ kind: 'finish' }]);
  const baseline = piece('cccc-1', [{ kind: 'finish' }]);
  const check = (chats) => journeys.A10.check({ api }, { answer: {}, chats });
  assert.equal((await check([last, baseline])).find(({ what }) => what.startsWith('決定都是')).ok, false);
  const good = await check([first, baseline]);
  assert(good.filter(({ ok }) => ok !== null).every(({ ok }) => ok));
  assert.equal(good.find(({ ok }) => ok === null).found.rows[0].observation.spent, 275);
  rows[1].condition = 'no_preferences';
  reports[0].limitations.push('same_without_preferences');
  assert.equal((await check([first, baseline]))[0].ok, false);
});
test('A8 核對新手指名的備份；另一份完好的備份不能補足壞檔', async () => {
  const downloads = mkdtempSync(path.join(tmpdir(), 'review-backup-'));
  try {
    const names = ['A-good.json', 'B-bad.json'];
    for (const name of names) writeFileSync(path.join(downloads, name), JSON.stringify({ name, person: '阿瓊', memory: '先問價錢再決定要不要買。' }));
    const api = async (_, route, file) => route === '/aeon/copies' ? { copies: [] } :
      { ok: file.name === names[0], contents: { residents: 4, worlds: 1 } };
    const checked = async (answer) => (await journeys.A8.check({ api }, { downloads, answer: { answer } })).find(({ what }) => what.includes('放得回去')).ok;
    assert.equal(await checked('我交 B-bad.json。'), false);
    assert.equal(await checked('我交 A-good.json。'), true);
    assert.equal(await checked('我交不存在的檔案 other.json。'), false);
  } finally {
    rmSync(downloads, { recursive: true, force: true });
  }
});
test('證據不足、示範和漏交各自計數，不能以看過示範蓋掉答錯的結論', () => {
  const source = { ...verdict('決定都是 AI 做的', false), demo_only: true };
  const pending = verdict('結論與資料相同', null);
  assert.equal(results.outcomeOf(record([source, pending], [verdict(pending.what, false)])), '沒完成');
  assert.equal(results.outcomeOf(record([source, pending], [verdict(pending.what, true)])), '看過示範');
  assert.equal(results.outcomeOf(record([{ ...source, demo_only: false, missing_external_receipt: true }], [])), '還沒判讀');
  assert.equal(results.outcomeOf(record([{ ...source, demo_only: false }], [])), '沒完成');
  assert.equal(results.outcomeOf({ ...record([one], []), code: 1 }), '還沒判讀');
  assert.equal(results.validJudgment({ checks: [pending, pending] }, { ...counts, points: [verdict(pending.what, true), one] }), false);
});

test('A1 與 A10、A11 使用各自的題目與判讀標準', () => {
  const standards = ['A1', 'A10', 'A11'].map((job) => results.standardOf(job));
  assert.match(standards[0], /六題答對五題/);
  assert.doesNotMatch(standards[0], /各組的結果/);
  assert.match(standards[1], /各組的結果/);
  assert.doesNotMatch(standards[1], /六題答對五題/);
  assert.doesNotMatch(standards[2], /六題答對五題|各組的結果/);
});
test('總表以產品和判讀版本分組，缺報仍列入，走錯與求助不以自評代替', (t) => {
  const place = mkdtempSync(path.join(tmpdir(), 'review-results-'));
  const previous = process.cwd();
  const messages = [];
  t.mock.method(console, 'log', (line) => messages.push(line));
  try {
    process.chdir(place);
    const folder = 'review/rounds/test/red';
    mkdirSync(folder, { recursive: true });
    const completed = { ...record([one], []), job: 'A9', name: 'novice-A9-1', commit: 'v1', thread: 'first', rubric: { revision: 'revision-one' } };
    const interrupted = { job: 'A6', name: 'novice-A6-1', commit: 'v1', rubric: completed.rubric };
    const second = { ...completed, name: 'novice-A9-2', thread: 'second', rubric: { revision: 'revision-two' }, judged: undefined };
    for (const run of [completed, interrupted, second]) writeFileSync(path.join(folder, run.name + '.json'), JSON.stringify(run));
    results.showResults(null, { round: 'test', commit: 'v1' });
    const output = messages.join('\n');
    assert.match(output, /revision-one，共 2 次：完成 1、看過示範 0、沒完成 0、還沒判讀 1/);
    assert.match(output, /revision-two，共 1 次：完成 0、看過示範 0、沒完成 0、還沒判讀 1/);
    assert.match(output, /走錯次數的中位數 待判，求助共 待判 次/);
  } finally {
    process.chdir(previous);
    rmSync(place, { recursive: true, force: true });
  }
});
test('A2 以已保存的那一步匹配角色、閱讀對象與理由，其他聊天的相同意圖不能代替', async () => {
  const choice = { kind: 'read', source: 'roster', intent: '看班表', reason: '準備出門' };
  const life = { completed: 1, last: { action_id: 'first', ...choice } };
  const api = readIn({
    '/residents': { residents: [{ id: 'me', name: '阿寧', persona: '好奇' }] },
    '/residents/me/life': { life, actions: [{ action_id: 'first', decision: choice, step: 1, title: '班表' }] },
  });
  const match = async (change, words) => (await journeys.A2.check({ api }, {
    answer: {}, chats: [chat(JSON.stringify({ ...choice, ...change }), words)],
  })).find(({ requires_ai }) => requires_ai).ok;
  assert.equal(await match({}, '阿寧-1-選擇'), true);
  assert.equal(await match({ source: 'newspaper' }, '阿寧-1-選擇'), false);
  assert.equal(await match({}, '阿寧-2-選擇'), false);
  assert.equal(await match({ reason: '我自行編寫' }, '阿寧-1-選擇'), false);
});
test('A5 灌入交辦異常的歷史警示，模擬與紀元均已實際暫停', async () => {
  const place = mkdtempSync(path.join(tmpdir(), 'review-stopped-'));
  try {
    await writeHistory(place, { ...journeys.A5.history, stoppedMarket: true });
    const db = new DatabaseSync(path.join(place, 'aeon.sqlite'), { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT count(*) AS n FROM tasks WHERE kind = 'assignment' AND status = 'done'").get().n, 200);
      assert.equal(db.prepare("SELECT count(*) AS n FROM alerts WHERE status = 'acked'").get().n, 500);
      const alert = db.prepare("SELECT summary, world_id, key_id FROM alerts WHERE status = 'open' AND severity = 'critical'").get();
      assert.match(alert?.summary ?? '', /外包廠商的 AI/);
      assert.equal(db.prepare('SELECT status FROM worlds WHERE id = ?').get(alert.world_id).status, 'paused');
      assert.equal(db.prepare('SELECT label FROM keys WHERE id = ?').get(alert.key_id).label, '外包廠商的 AI');
      assert.equal(db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'aeon_paused'").get().n, 1);
    } finally {
      db.close();
    }
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
});
