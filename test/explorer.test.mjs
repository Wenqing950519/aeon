import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, explore } from '../scripts/demo-decisions.mjs';
import { exchange } from '../scripts/life-transport.mjs';
import { populatePreview } from '../scripts/life-preview-data.mjs';
import { openBase } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

const clientFor = (base, secret) => (operation, body) => successful(base.agent(secret, 'life_' + operation, body));

test('the local explorer picks a question from what it actually read, never from an unopened lead', async (t) => {
  const { base, key } = await firstMorning(t);
  const packet = await successful((await key('same-choices')).next());
  const ask = async (text) => {
    const material = { title: '值班日誌', text };
    const next_sources = [{ id: 'tree', title: '樹下的椅子', text: '未讀的內文' }];
    const send = async (name, input) => {
      if (name === 'next') return packet;
      if (name === 'prepare') return { source: input.source, material, next_sources };
      return { released: true, question: input.result.open_question };
    };
    let question;
    await explore(send, { steps: 1, random: () => 0.5, onSaved: (r) => { question = r.question; } });
    assert.doesNotMatch(question, /合得起來|未讀的內文/);
    return question;
  };
  assert.match(await ask('有三人入場。沒有註明離場時間。'), /離場時間/);
  assert.match(await ask('旅客希望保留舊車票。'), /保留舊車票/);
  assert.match(await ask('借用一次 5 點，運費另計。'), /運費/);
  assert.match(await ask('天色漸暗。'), /樹下的椅子/);
  assert.equal(await base.store.count('tasks'), 0);
});

test('an offline handoff honours an interrupted rest and records an unobserved reflection as unknown', async (t) => {
  for (const kind of ['rest', 'reflect']) {
    const { base, id, key, detail } = await firstMorning(t);
    const before = await key('morning');
    const step = await successful(before.prepare(await successful(before.next()), 'unfinished', undefined, { kind }));
    await successful(before.yieldLife(step));
    const client = clientFor(base, await base.key({ type: 'life', resident_id: id }));
    assert.equal((await explore(client, { steps: 1 })).saved, 1);
    const { actions, life } = await detail();
    assert.deepEqual([actions.length, life.remaining, life.pending_id], [1, 19, null]);
    if (kind === 'rest') {
      assert.equal(life.status, 'resting');
      assert.equal(actions[0].result.verification, 'rest');
    } else {
      assert.equal(life.completed, 0);
      const later = await successful(before.next());
      assert.deepEqual(later.evidence.map((e) => [e.action_id, e.outcome, e.observed]), [['unfinished', 'unknown', null]]);
    }
  }
});

test('the separate preview exercises the normal protocol once, with no assignments or surviving initial key', async (t) => {
  const base = openBase(t);
  assert.equal(await populatePreview(base.ctx), true);
  const { residents } = await base.must('GET', '/api/life');
  assert.ok(residents.every((person) => person.demo && person.enabled && person.completed >= 1 && !person.connection));
  assert.equal(residents.reduce((sum, person) => sum + person.completed, 0), 12);
  assert.deepEqual(residents.map((person) => person.completed), [3, 3, 3, 3]);
  assert.ok((await base.must('GET', '/api/keys')).keys.every((key) => key.status === 'revoked'));
  assert.equal(await base.store.count('tasks'), 0);
  assert.equal(await populatePreview(base.ctx), false);
  assert.deepEqual((await base.must('GET', '/api/life')).residents, residents);
});

test('a lost commit acknowledgement is retried once with an identical payload, never a new step', async (t) => {
  const { base, id, detail } = await firstMorning(t);
  const agent = clientFor(base, await base.key({ type: 'life', resident_id: id }));
  const requests = [];
  const fetcher = async (url, init) => {
    const op = url.split('_').at(-1);
    const response = await agent(op, JSON.parse(init.body));
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    if (op === 'commit' && requests.push(init.body) === 1) throw new TypeError('connection interrupted');
    return Response.json(response);
  };
  const call = exchange('http://127.0.0.1:8800/', 'unused', fetcher);
  assert.equal((await explore(call, { steps: 1 })).saved, 1);
  assert.equal(requests.length, 2);
  assert.equal(requests[0], requests[1]);
  assert.equal((await detail()).life.remaining, 19);
  for (const origin of ['http://aeon.invalid', 'https://aeon.invalid/?a', 'https://name@aeon.invalid', 'file:///']) {
    assert.throws(() => exchange(origin, 'unused', fetcher));
  }
});

test('the local explorer uses only public choices, never the contents of an unopened source', async (t) => {
  const { base, id, key } = await firstMorning(t);
  const tool = await key('context');
  const empty = await successful(tool.next());
  const choices = { ...empty, notices: [
    { text: '渡船沒有開。', available: ['pier', 'ferry'], titles: ['碼頭候船處', '渡船時刻表'] },
    { text: '河岸邊有一間圖書館。', available: ['library', 'route'], titles: ['開館公告', '末班車與步道'] },
  ] };
  const noMemory = decide(choices, () => 0.4);
  assert.ok(['pier', 'ferry'].includes(noMemory.source));
  await base.must('POST', `/api/residents/${id}/memory/add`, { text: '我對圖書館開館公告特別感興趣。', importance: 9 });
  const after = await successful(tool.next());
  const learned = decide({ ...choices, you: after.you }, () => 0.4);
  assert.equal(learned.source, 'library');
  assert.doesNotMatch(JSON.stringify(learned), /九點|雨天/);
  const reaction = decide({ ...choices, evidence: [{ source: 'district-v1/pier' }, { source: 'district-v1/ferry' }] }, () => 0.4);
  assert.ok(['library', 'route'].includes(reaction.source));
  const fresh = decide({ ...choices, read_counts: { pier: 5, library: 2, route: 1 } }, () => 0.4);
  assert.equal(fresh.source, 'ferry');
  const crowd = { ...choices, board: Array.from({ length: 6 }, (_, i) => ({ id: 'post' + i, next_sources: [{ id: 'pier', title: '碼頭候船處' }] })) };
  const independent = decide({ ...crowd, read_counts: { pier: 1 } }, () => 0.1);
  assert.ok(!independent.reply_to && independent.source !== 'pier');
  assert.match(independent.reason, /還沒讀過/);
  assert.ok(decide(crowd, () => 0.5).reply_to);
});

test('read counts outlive recent evidence, exclude failed readings and do not cross to a neighbour', async (t) => {
  const { base, id, key } = await firstMorning(t);
  const a = await key('first');
  let point = await successful(a.next());
  point = await a.read(point, 'book', 'roster');
  point = await a.read(point, 'failed', 'roster', { outcome: 'unavailable' });
  for (let i = 0; i < 7; i++) point = await a.read(point, 'repeat' + i, 'radio');
  await successful(a.yieldLife(point));
  const next = await successful((await key('later')).next());
  assert.ok(next.evidence.every((entry) => entry.source === 'district-v1/radio'));
  assert.deepEqual(next.read_counts, { roster: 1, radio: 7 });
  assert.equal(next.resident_id, id);
  const { resident } = await base.must('POST', '/api/residents', { name: '森' });
  await base.must('POST', '/api/life', { residents: [resident.id], enabled: true, grant: 2 });
  const visitor = connection(base, await base.key({ type: 'life', resident_id: resident.id }), 'fresh');
  assert.deepEqual((await successful(visitor.next())).read_counts, {});
});

test('a bounded rule-based visit rotates residents, uses the board, yields and never spends outside its allowance', async (t) => {
  const { base, id, detail } = await firstMorning(t, { settings: { social: true } });
  const { resident: other } = await base.must('POST', '/api/residents', { name: '林岸' });
  await base.must('POST', '/api/life', { residents: [other.id], grant: 4, enabled: true, social: true });
  const { secret } = await base.must('POST', '/api/keys', { label: 'offline', scope: { type: 'life' }, step_limit: 5 });
  const tally = [];
  const visit = await explore(clientFor(base, secret), { steps: 7, random: () => 0.3, onSaved: (r) => tally.push(r) });
  assert.equal(visit.status, 'budget_end');
  assert.equal(tally.length, 5);
  assert.deepEqual(new Set(tally.map((item) => item.resident_id)), new Set([id, other.id]));
  const actions = await base.store.list('life_actions');
  assert.ok(actions.every(({ result }) => result.verification === 'offline' && result.environment.client === '示範代打'));
  assert.ok(actions.some((row) => row.reply_to));
  assert.ok(actions.some((row) => row.published));
  assert.ok((await detail()).life.open_question);
  assert.equal((await base.store.list('lives')).every((life) => life.owner === null), true);
  assert.equal(await base.store.count('tasks'), 0);
});

test('the explorer does not silently resolve an outstanding public read or invent an outcome on an interrupted response', async (t) => {
  const source = 'https://example.org/news';
  const { base, id, detail } = await firstMorning(t, { settings: { web_sources: [source] } });
  const a = connection(base, await base.key({ type: 'life_web' }), 'reader', { capabilities: ['web'] });
  const chosen = await successful(a.prepare(await successful(a.next()), 'article', source, { kind: 'web' }));
  await successful(a.yieldLife(chosen));
  const secret = await base.key({ type: 'life', resident_id: id });
  const run = await explore(clientFor(base, secret), { steps: 3 });
  assert.equal(run.status, 'unconfirmed');
  const { life, actions } = await detail();
  assert.deepEqual([life.status, life.remaining, actions[0].receipt], ['unconfirmed', 19, null]);
  const { resident: other } = await base.must('POST', '/api/residents', { name: '林間' });
  await base.must('POST', '/api/life', { residents: [other.id], grant: 4, enabled: true });
  const others = await explore(clientFor(base, await base.key({ type: 'life' })), { steps: 3 });
  assert.equal(others.saved, 3);
  assert.equal((await detail()).life.pending_id, 'article');
  const online = await successful(a.next());
  assert.equal(online.resident_id, id);
  assert.equal(online.pending.can_resume, true);
});
