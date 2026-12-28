import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explorationBrief } from '../public/js/exploration-brief.mjs';
import { lifeBrief, taskBrief } from '../public/js/life-brief.mjs';
import { ORIGIN } from './helpers.mjs';

const CODE = 'one-time-code';
const [FIRST, SECOND] = ['res_first', 'res_second'];
const visit = { id: 'timed_one', minutes: 30, wrap_minutes: 3, step_limit: 40, steps_used: 0, parallelism: 2, web_limit: 5, web_used: 0, search: true, search_scope: 'web', social: true };
const explore = (...resident_ids) => explorationBrief({ ...visit, resident_ids }, CODE, ORIGIN);
const live = (who) => lifeBrief({ origin: ORIGIN, code: CODE, steps: 7, request: 'visit', ...who });
const work = (who) => taskBrief({ origin: ORIGIN, code: CODE, ...who });

const ALONE = { explore: explore(FIRST), life: live({ resident: FIRST }), listed: live({ residents: [FIRST] }), tasks: work({ type: 'resident', resident: FIRST }) };
const SEVERAL = { explore: explore(FIRST, SECOND), life: live({ residents: [FIRST, SECOND] }), whoever: live({}), tasks: work({ type: 'all' }), world: work({ type: 'world' }) };
const FENCE = '-'.repeat(16);
const wordsOf = (text) => text.split(FENCE)[1];

test('whoever reads the text of one resident is that resident, and nobody else is mentioned', () => {
  for (const [name, text] of Object.entries(ALONE)) {
    assert.match(text, /你就是.*一位居民，這段對話從頭到尾都是你自己/, name);
    assert.match(text, /用「我」來想事情，自己決定，自己行動/, name);
    assert.ok(!/子代理|扮演|陪|〔/.test(text), name);
  }
});

test('with several residents the conversation is nobody, and hands each one the same words', () => {
  for (const [name, text] of Object.entries(SEVERAL)) {
    const parts = text.split(FENCE);
    assert.equal(parts.length, 3, `${name}: one part to hand on`);
    const [mine, words, after] = parts;
    assert.equal(after, '', name);
    assert.match(mine, /你不是任何一位居民/, name);
    assert.match(mine, /每位居民由一個全新的子代理擔任/, name);
    assert.match(mine, /不要替居民做決定，也不要自己領取/, name);
    assert.ok(!mine.includes('用「我」來想'), `${name}: only a resident thinks as one`);
    assert.match(words, /這段對話從頭到尾都是你自己，沒有別的居民/, name);
    assert.match(words, /專案說明、不相干的檔案、原本的記憶和其他對話都不是你的經歷/, name);
    assert.match(words, /其他子資料夾是別人的，不要打開/, name);
    // A subagent must neither use up the code nor learn who else there is.
    assert.ok(![CODE, FIRST, SECOND, '子代理', '扮演'].some((word) => words.includes(word)), name);
    assert.ok(!/扮演|陪/.test(text), name);
  }
});

test('every place that takes another id for each resident is marked, and the request ids differ', () => {
  for (const name of ['explore', 'life', 'tasks']) assert.ok(wordsOf(SEVERAL[name]).includes('〔居民代號〕'), name);
  const claimOf = (words) => JSON.parse(words.match(/\{"[^]*?\]\}/)[0]);
  assert.deepEqual(claimOf(wordsOf(SEVERAL.explore).replaceAll('〔居民代號〕', FIRST)), { resident_id: FIRST, request_id: `visit-${FIRST}`, max_steps: 40, capabilities: ['offline', 'search'] });
  assert.deepEqual(claimOf(wordsOf(SEVERAL.life).replaceAll('〔居民代號〕', SECOND)), { request_id: `visit-${SECOND}`, max_steps: 7, resident_id: SECOND, capabilities: ['offline'] });
  const whoever = wordsOf(SEVERAL.whoever);
  assert.ok(!whoever.includes('〔居民代號〕'));
  assert.deepEqual(claimOf(whoever.replaceAll('〔編號〕', '2')), { request_id: 'visit-2', max_steps: 7, capabilities: ['offline'] });
});

test('tasks are taken by name, and what belongs to no resident goes to an AI of its own', () => {
  assert.ok(ALONE.tasks.includes(`python3 aeon.py next --resident ${FIRST}`));
  assert.match(SEVERAL.tasks, /waiting_residents/);
  assert.match(SEVERAL.tasks, /一位交回再換下一位/);
  assert.match(SEVERAL.tasks, /python3 aeon\.py next --resident none/);
  const host = work({ type: 'host' });
  assert.match(host, /只當主持人，不當任何一位居民/);
  assert.ok(!host.includes('子代理'));
});
