import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../scripts/demo-decisions.mjs';
import { afterCommit, emptyHistory } from '../src/core/life-history.mjs';
import { openBase } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

test('interests respond to distinct evidence and goals survive handoff, detours and restore', async (t) => {
  const { base, id, key, detail } = await firstMorning(t);
  const a = await key('north');
  const first = await successful(a.next());
  const question = '我要比較圖書館開館時間跟末班車。';
  let cursor = await a.read(first, 'visit', 'library', { goal: { action: 'set', text: question } });
  cursor = await a.read(cursor, 'repeat', 'library');
  cursor = await a.read(cursor, 'told', 'market', {}, { directed: true });
  await successful(a.yieldLife(cursor));
  const b = await key('south');
  const next = await successful(b.next());
  assert.equal(next.growth.goal.text, question);
  assert.equal(next.growth.interests.length, 1);
  assert.equal(next.growth.interests[0].count, 1);
  assert.equal(decide(next, () => 0.49).source, 'route');
  cursor = await b.read(next, 'check', 'route', { goal: { action: 'complete' } });
  await successful(b.yieldLife(cursor));
  const { growth } = await detail();
  assert.equal(growth.goal, null);
  assert.equal(growth.history[0].status, 'completed');
  assert.equal(growth.interests[0].count, 2);
  const fresh = openBase(t);
  await fresh.must('POST', '/api/aeon/import', { backup: await base.must('GET', '/api/aeon/export') });
  assert.deepEqual((await fresh.must('GET', `/api/residents/${id}/life`)).growth, growth);
});

test('a goal that follows from a question says what to read, and a step from before is replayed in its own words', async (t) => {
  const { key, detail } = await firstMorning(t);
  const a = await key('any');
  await a.read(await successful(a.next()), 'visit', 'roster', { open_question: '平日怎麼收件？' });
  const { growth: { goal } } = await detail();
  assert.equal(goal.text, '帶著這個問題去看「平日收件服務欄」：平日怎麼收件？');
  assert.equal(goal.target, 'dropbox');

  const row = { seq: 1, attempts: 1, decision: { kind: 'read', source: 'roster', intent: '看看', reason: '想知道' } };
  const replay = (version) => afterCommit(emptyHistory(), row, { outcome: 'ok', verification: 'offline', source: 'roster', observed: '…',
    open_question: '平日怎麼收件？', environment: {}, growth_version: version }, null, '2026-10-01T00:00:00.000Z').last.growth;
  assert.equal(replay(1).goal.text, '查閱「平日收件服務欄」來追查問題平日怎麼收件？');
  assert.equal(replay(2).goal.text, goal.text);
  for (const unknown of [undefined, 3, 'constructor']) assert.equal(replay(unknown), undefined);
});

test('confirmed replies build reciprocal connections and withdrawal hides both ends', async (t) => {
  const { base, id, key, detail, configure } = await firstMorning(t, { settings: { social: true } });
  const friend = (await base.must('POST', '/api/residents', { name: '雨岸' })).resident.id;
  await base.must('POST', '/api/life', { residents: [friend], grant: 6, enabled: true, social: true });
  const a = await key('local');
  const b = connection(base, await base.key({ type: 'life', resident_id: friend }), 'peer');
  await a.read(await successful(a.next()), 'posting', 'roster', { publish: true });
  const invitation = await successful(b.next());
  await b.read(invitation, 'reply', 'dropbox', { publish: true }, { reply_to: invitation.board[0].id });
  const returned = await successful(a.next());
  assert.equal(returned.growth.relationships[0].received, 1);
  await a.read(returned, 'response', 'roster', { publish: true }, { reply_to: returned.board[0].id });
  assert.equal((await detail()).growth.relationships[0].mutual, true);
  const peer = await successful(b.next());
  assert.equal(peer.growth.relationships[0].mutual, true);
  assert.ok(!JSON.stringify(peer.growth).includes(id));
  await configure({ social: false });
  assert.deepEqual((await successful(b.next())).growth.relationships, []);
  assert.deepEqual((await detail()).growth.relationships, []);
});

test('a goal cannot repeat a withheld proposal, or be completed without a goal', async (t) => {
  const { key } = await firstMorning(t);
  const a = await key('model');
  const prepared = await successful(a.prepare(await successful(a.next()), 'item', 'seed'));
  const text = '這個種子袋需要查核。';
  for (const goal of [{ action: 'set', text }, { action: 'complete' }]) {
    assert.equal((await a.commit(prepared, { goal, lesson: { text } })).status, 422);
  }
  await successful(a.commit(prepared, { open_question: '收穫後要帶回幾袋？' }));
  const next = await successful(a.next());
  assert.match(next.growth.goal.text, /^帶著這個問題去看「.+」：收穫後要帶回幾袋？$/);
  await a.read(next, 'elsewhere', 'plan', { goal: { action: 'drop' } });
  const after = await successful(a.next());
  assert.equal(after.growth.goal, null);
  assert.equal(after.growth.history[0].status, 'dropped');
});
