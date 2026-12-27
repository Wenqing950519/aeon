import assert from 'node:assert/strict';
import test from 'node:test';
import { contrast, over, wrongWords } from './page-check.browser.mjs';

const WHITE = [255, 255, 255];

test('contrast is measured as in WCAG 2.2, whichever colour is on top', () => {
  assert.equal(contrast([0, 0, 0], WHITE), 21);
  assert.equal(contrast(WHITE, WHITE), 1);
  assert.equal(contrast([118, 118, 118], WHITE).toFixed(2), '4.54');
  assert.equal(contrast(WHITE, [119, 119, 119]).toFixed(2), '4.48');
});

test('a see-through colour counts as what is really seen', () => {
  assert.deepEqual(over([0, 0, 0, 0.5], WHITE), [127.5, 127.5, 127.5]);
  assert.deepEqual(over([10, 20, 30, 1], WHITE), [10, 20, 30]);
  assert.deepEqual(over([10, 20, 30, 0], WHITE), WHITE);
});

test('codes, words of the program and words nobody uses any more are found', () => {
  assert.deepEqual(wrongWords('讓 AI 連進來，或是貼給聊天 AI。'), []);
  assert.deepEqual(wrongWords('還有 undefined 步'), ['程式的字「undefined」']);
  assert.deepEqual(wrongWords('res_abcdefgh2k 正在接手文字'), ['內部代號「res_abcdefgh2k」', '舊的用詞「接手文字」']);
  assert.deepEqual(wrongWords('以前叫「任務鑰匙」，背後是資料庫'), ['舊的用詞「任務鑰匙」', '工程用語「資料庫」']);
  assert.deepEqual(wrongWords('以前叫「任務鑰匙」，背後是資料庫 null', { inWordList: true }), ['程式的字「null」']);
});
