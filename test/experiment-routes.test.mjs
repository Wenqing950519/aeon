import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBase } from './helpers.mjs';
import { successful } from './life-helpers.mjs';

test('an isolated pair keeps the same resident and seed, but only one copy sees the assigned reading', async (t) => {
  const base = openBase(t);
  const { must } = base;
  const { resident: { id } } = await must('POST', '/api/residents', { name: '阿荷', persona: '喜歡比較市價。' });
  const ledger = () => must('GET', '/api/residents/' + id + '/ledger');
  const before = await ledger();
  const text = '港口市集的藍色貨櫃有雨天補貼。';
  const { corpus } = await must('POST', '/api/corpora', { name: '市集資料', documents: [{ title: '港口市集', text }] });
  const groups = ['甲', '乙'].map((name) => ({ name, residents: [id], exposed: name === '甲' }));
  const { experiment } = await must('POST', '/api/experiments', {
    name: '補貼對照', template: 'harbor', seed: 37, design: 'isolated', groups, corpus_id: corpus.id, max_rounds: 1,
  });
  assert.equal(experiment.corpus_hash, corpus.corpus_hash);
  assert.deepEqual((await must('GET', '/api/experiments')).experiments, [experiment]);
  assert.equal(experiment.worlds.length, 2);
  const copies = new Set();
  for (const { world_id, group, status } of experiment.worlds) {
    assert.equal(status, 'draft');
    await must('POST', '/api/worlds/' + world_id + '/start', {});
    const key = await base.key({ type: 'world', world_id });
    const packet = await successful(base.agent(key, 'next'));
    assert.equal(JSON.stringify(packet).includes(text), group === '甲');
    assert.notEqual(packet.you.resident_id, id);
    copies.add(packet.you.resident_id);
    await successful(base.agent(key, 'act', { task_id: packet.task.id, action: { kind: 'pass' } }));
  }
  assert.equal(copies.size, 2);
  const report = await must('GET', '/api/experiments/' + experiment.id);
  assert.equal(report.rows.length, 2);
  assert.ok(report.csv.includes(corpus.corpus_hash));
  assert.deepEqual(await ledger(), before);
});
