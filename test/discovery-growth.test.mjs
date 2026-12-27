import assert from 'node:assert/strict';
import { test } from 'node:test';
import { growthOf } from '../src/core/growth.mjs';
import { afterCommit, emptyHistory } from '../src/core/life-history.mjs';

const store = { list: async () => [] };
const at = '2026-10-01T00:00:00.000Z';
const question = '怎樣比較兩次觀測？';
const raw = '這是私人查詢與外部原文';
const actions = ['index', 'note', 'search', 'open', 'compute', 'invite', 'reply', 'publish'];
const observationOf = (life) => growthOf(store, life, { observe: true });

function read(life, source, origin, progress = {}) {
  const row = { seq: life.revision + 1, attempts: 1, decision: { kind: 'read', source, origin, open_question: life.open_question } };
  const result = { growth_version: 2, outcome: 'ok', verification: 'offline', environment: {}, source, ...progress };
  return { ...life, ...afterCommit({ ...life, revision: row.seq }, row, result, null, at) };
}

test('a timed district read keeps suggested links out of a resident’s own goals', () => {
  const origin = { exploration: 'session-of-this-resident' };
  const first = read(emptyHistory(), 'library', origin);
  const asked = read(first, 'roster', origin, { open_question: question });
  assert.equal(asked.open_question, question);
  assert.ok(asked.next_options.includes('dropbox'));
  assert.equal(asked.last.growth.goal, null);
  const chosen = read(asked, 'dropbox', origin, { goal: { action: 'set', text: question } });
  assert.equal(chosen.last.growth.goal.text, question);
  assert.equal(read(chosen, 'library', origin, { goal: { action: 'drop' } }).last.growth.history[0].status, 'dropped');
  const older = read(first, 'roster', {}, { open_question: question });
  assert.equal(older.last.growth.goal.target, 'dropbox');
  const carried = read(older, 'dropbox', origin);
  assert.deepEqual(carried.last.growth.goal, older.last.growth.goal);
  assert.equal(read(carried, 'roster', origin, { goal: { action: 'complete' } }).last.growth.history[0].status, 'completed');
});

function step(life, action, progress = {}, overrides = {}) {
  const decision = { kind: 'discover', source: null, tool: { action, query: raw }, intent: life.last?.growth?.goal?.text || life.open_question || life.web_question,
    open_question: life.open_question, web_question: life.web_question };
  const row = { seq: life.revision + 1, attempts: 1, decision, ...overrides };
  const result = { growth_version: 2, outcome: 'ok', verification: 'discovery', environment: {}, open_question: life.open_question,
    web_question: life.web_question, discovery: { action, status: 'ok', query: raw, text: raw, url: 'https://example.org/' + raw }, ...progress };
  return { ...life, ...afterCommit({ ...life, revision: row.seq }, row, result, null, at) };
}

test('a self-authored question survives a handoff without assigning a document or a goal', async () => {
  const first = step(emptyHistory(), 'index', { open_question: question });
  assert.equal(first.open_question, question);
  assert.equal(first.last.growth.goal, null);
  assert.deepEqual((await observationOf(first)).interests, []);
  const second = step(structuredClone(first), 'note');
  const [interest] = (await observationOf(second)).interests;
  assert.deepEqual((await growthOf(store, second)).interests, []);
  assert.deepEqual(interest.evidence, [{ step: 1, action: 'index' }, { step: 2, action: 'note' }]);
  assert.equal(interest.count, 2);
  assert.equal(second.last.growth.goal, null);
  assert.deepEqual(second, step(first, 'note'));
  assert.ok(!JSON.stringify(second.last.growth).includes(raw));
  assert.deepEqual(second.last.growth.recent, []);
  assert.deepEqual(second.preferences, []);
  const unconnected = step(first, 'compute', {}, { decision: { kind: 'discover', source: null, tool: { action: 'compute' }, intent: '試算圓周率。' } });
  assert.deepEqual((await observationOf(unconnected)).interests, []);
  const quoted = step(first, 'compute', {}, { decision: { kind: 'discover', source: null, tool: { action: 'compute' }, intent: '接著查「怎樣比較兩次觀測」。' } });
  assert.equal((await observationOf(quoted)).interests.length, 1);
});

test('only a deliberate choice sets, changes, finishes or drops a discovery goal', async () => {
  for (const action of actions) {
    const first = step(emptyHistory(), action, { goal: { action: 'set', text: question } });
    const second = step(first, 'open');
    assert.equal(second.last.growth.goal.text, question);
    assert.equal(second.last.growth.goal.target, null);
    const replaced = step(second, 'compute', { goal: { action: 'set', text: '重做計算' } });
    assert.equal(replaced.last.growth.history[0].status, 'deferred');
    for (const [move, status] of [['drop', 'dropped'], ['complete', 'completed']]) {
      const stopped = step(replaced, 'note', { goal: { action: move } });
      assert.equal(stopped.last.growth.goal, null);
      assert.equal(stopped.last.growth.history[0].status, status);
      assert.deepEqual((await observationOf(stopped)).interests, []);
    }
  }
});

test('exposure, redelivery, directed activity and unknown results do not qualify as voluntary corroboration', async () => {
  const first = step(emptyHistory(), 'index', { web_question: question });
  for (const [progress, overrides] of [
    [{}, { attempts: 2 }], [{}, { decision: { kind: 'discover', directed: true, source: null, tool: { action: 'search' } } }],
    [{ discovery: { action: 'search', status: 'failed' } }, {}], [{ discovery: { action: 'search', status: 'unknown' } }, {}],
    [{ discovery: { action: 'invite', status: 'ok' } }, {}],
  ]) {
    const next = step(first, 'search', progress, overrides);
    assert.deepEqual(next.last.growth, first.last.growth);
    assert.deepEqual((await observationOf(next)).interests, []);
  }
});

test('private evidence stops when its question is cleared, replaced outside a voluntary choice or withheld', async () => {
  const first = step(emptyHistory(), 'note', { web_question: question });
  const second = step(first, 'search');
  assert.equal((await observationOf(second)).interests.length, 1);
  assert.deepEqual((await growthOf({ list: async () => [{ text: question }] }, second, { observe: true })).interests, []);
  for (const value of ['', '明天的潮汐？']) {
    const changed = step(second, 'index', { web_question: value }, { attempts: 2 });
    assert.deepEqual((await observationOf(changed)).interests, []);
    const next = step(changed, 'note');
    assert.deepEqual((await observationOf(next)).interests, []);
  }
  const reset = step(second, 'note', { web_question: '另一個問題' });
  assert.deepEqual((await observationOf(reset)).interests, []);
  const cleared = step(second, 'note', { web_question: '' });
  assert.deepEqual((await observationOf(cleared)).interests, []);
});
