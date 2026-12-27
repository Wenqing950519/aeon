import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planCompute, saveCompute } from '../src/core/compute.mjs';
import { readWork } from '../src/core/local-index.mjs';
import { transact } from '../src/core/tx.mjs';
import { addResidents, openBase } from './helpers.mjs';

const tool = (program, data = [1, 2, 3, 4]) => ({ action: 'compute', title: '測量比較', program, data });

test('a compute plan normalizes whitespace and rejects everything outside the bounded language', () => {
  const value = tool(' sort   desc \r\n\r\n take\t3\r\n min ');
  assert.deepEqual(planCompute(value), tool('sort desc\ntake 3\nmin'));
  for (const candidate of [
    tool('while (true) {}'), tool('fetch https://example.com'), tool('read /data'), tool('eval 0'), tool('add 1e900'),
    tool('filter __proto__ 0'), tool('constructor'), tool('sort desc another'), tool('sum\nadd 1'), tool('take 1.5'),
    tool(Array(13).fill('add 1').join('\n')), tool('add 1', Array(257).fill(0)), tool('count', []),
    tool('add 1', [Infinity]), tool('add 1', [[1]]), tool('add 1', ['1']), tool('add 1', Array(1)),
    tool(`add ${'1'.repeat(600)}`), { ...tool('sum'), output: 99 }, { ...tool('sum'), action: 'note' },
  ]) assert.throws(() => planCompute(candidate), { code: 'invalid_input' }, candidate.program);
});

async function workspace(t) {
  const base = openBase(t);
  const [resident_id, stranger] = await addResidents(base.ctx, 2);
  const life = { resident_id };
  let number = 0;
  const compute = (tool) => {
    const action_id = `sample-${++number}`;
    const row = { id: `step-${number}`, action_id, resident_id, decision: { tool, origin: { exploration: 'this-session' } } };
    return transact(base.ctx, (tx) => saveCompute(tx, life, row));
  };
  return { base, life, stranger: { resident_id: stranger }, compute };
}

test('compute executes the plan and gives only its owner a reproducible private work', async (t) => {
  const { base, life, stranger, compute } = await workspace(t);
  const input = tool('add 2\nfilter gt 4\nstats');
  const result = await compute(input);
  assert.equal(result.status, 'ok');
  const output = { count: 2, sum: 11, mean: 5.5, min: 5, max: 6 };
  assert.deepEqual(result.output, output);
  const saved = await readWork(base.store, life, result.work_id);
  assert.deepEqual(saved.computation, { program: input.program, data: input.data, output });
  assert.deepEqual([saved.title, saved.action_id, saved.session], [input.title, 'sample-1', 'this-session']);
  assert.equal(await readWork(base.store, stranger, result.work_id), null);
});

test('comparison, transformation, and reductions agree on empty and nonempty series', async (t) => {
  const { compute } = await workspace(t);
  for (const [source, expected] of [
    ['multiply -2\nsubtract 1\ndivide 2\nsort asc\ntake 2', [-4.5, -3.5]],
    ['filter lt 3\nfilter gte 2\nfilter lte 2\nfilter eq 2\ncount', 1],
    ['filter gt 20\nstats', { count: 0, sum: 0, mean: null, min: null, max: null }],
    ['take 0\nsum', 0], ['max', 4], ['min', 1], ['mean', 2.5],
  ]) assert.deepEqual((await compute(tool(source))).output, expected, source);
  const data = Array.from({ length: 256 }, (_, index) => index);
  assert.deepEqual((await compute(tool(`${'add 1\n'.repeat(11)}count`, data))).output, 256);
});

test('out-of-range arithmetic is recorded as a failure without creating successful work', async (t) => {
  const { base, life, compute } = await workspace(t);
  for (const value of [tool('divide 0'), tool('multiply 2', [Number.MAX_VALUE]), tool('sum', [Number.MAX_VALUE, Number.MAX_VALUE])]) {
    const result = await compute(value);
    assert.equal(result.status, 'failed');
    assert.equal(result.work_id, undefined);
  }
  assert.equal(await readWork(base.store, life, 'step-1'), null);
});

test('an elapsed compute deadline stops the pipeline before saving work', async (t) => {
  let now = 0;
  const clock = t.mock.method(performance, 'now', () => { now += 100; return now; });
  const run = saveCompute(null, null, { decision: { tool: tool('add 1\nsum') } });
  clock.mock.restore();
  assert.deepEqual(await run, { status: 'failed', summary: '運算已到時間上限。' });
  assert.equal(now, 200);
});
