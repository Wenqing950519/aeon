import assert from 'node:assert/strict';
import test from 'node:test';
import { smallPage } from './small-page.mjs';

const page = smallPage();
const { inWords, miniBars, sayParts, track } = await import('../public/js/charts.mjs');
const { lineChart } = await import('../public/js/plots.mjs');
const { letGo } = await import('../public/js/focus.mjs');
const { fill, h } = await import('../public/js/ui.mjs');

test('a small chart says its numbers to people who cannot see it', () => {
  const days = [['12/25', 0], ['12/26', 1200], ['12/27', null]].map(([label, value]) => sayParts(label, [{ label: '每天完成的任務', value }]));
  assert.equal(inWords('每天完成的任務', days), '每天完成的任務：12/25 0，12/26 1,200，12/27 未知');
  assert.equal(inWords('還沒有回合', []), '還沒有回合');
});

test('a column with several parts names those that count', () => {
  const parts = [{ label: '有行動', value: 5 }, { label: '先不動', value: 1 }, { label: '被略過', value: 0 }];
  assert.equal(sayParts('第 2 回合', parts), '第 2 回合 有行動 5、先不動 1');
  assert.equal(sayParts('第 3 回合', parts.map((part) => ({ ...part, value: 0 }))), '第 3 回合 0');
});

test('of a long chart only the latest marks are read out, and it says so', () => {
  const said = inWords('每回合的決定', Array.from({ length: 40 }, (_, index) => `第 ${index + 1} 回合 3`));
  assert.ok(said.startsWith('每回合的決定，最近 14 個：第 27 回合 3，') && said.endsWith('第 40 回合 3'), said);
});

test('small bars tell every hour of a day, and of many people the first ones', () => {
  const said = (count) => miniBars(Array.from({ length: count }, (_, index) => ({ label: `${index}`, value: 1 })), { label: '最近完成' }).getAttribute('aria-label');
  assert.ok(said(24).startsWith('最近完成：0 1，') && said(24).endsWith('，23 1'), said(24));
  assert.ok(said(200).startsWith('最近完成，前 24 個：0 1，') && said(200).endsWith('，23 1'), said(200));
});

test('the numbers behind a long plot come a part at a time, and the arrows go through all of it', () => {
  const x = Array.from({ length: 120 }, (_, index) => index + 1);
  const plot = lineChart({ label: '剩下的點數', x, xLabel: '回合', series: [{ name: '曉安', values: x.map((round) => 1000 - round) }] });
  fill(page.body, plot);
  const named = (name) => plot.querySelector(`[aria-label="${name}"]`);
  const rows = () => plot.querySelectorAll('tbody tr').map(({ children }) => children.map(({ textContent }) => textContent));
  named('看數字').click();
  assert.deepEqual([rows().length, rows()[0], rows().at(-1)], [50, ['1', '999'], ['50', '950']]);
  named('下一頁').click();
  named('下一頁').click();
  assert.deepEqual([rows().length, rows().at(-1)], [20, ['120', '880']]);
  named('看圖').click();
  for (const [key, isHandled] of [['Home', true], ['ArrowRight', true], ['End', true], ['a', false]]) assert.equal(named('剩下的點數').press(key).defaultPrevented, isHandled, key);
});

test('a chart that is drawn again goes on from the same mark, and its bubble goes when the mark does', () => {
  const host = h('main');
  const rounds = (count) => Array.from({ length: count }, (_, index) => ({ label: `第 ${index + 1} 回合`, state: 'past', parts: [{ label: '有行動', value: index }] }));
  const draw = (count) => fill(host, track(rounds(count), { label: '每回合的決定', isAlone: true }), lineChart({ label: '剩下的點數', x: ['1', '2', '3'], xLabel: '回合', series: [{ name: '曉安', values: [3, 2, 1] }] }));
  fill(page.body, host);
  draw(8);
  const figure = () => host.querySelector('.track');
  figure().focus();
  figure().press('ArrowLeft');
  figure().press('ArrowLeft');
  const bubble = page.querySelector('.tooltip');
  const states = [];
  Object.assign(bubble, { showPopover: () => states.push(bubble.children[0].textContent), hidePopover: () => states.push('gone') });
  figure().press('ArrowLeft');
  assert.equal(states.at(-1), '第 5 回合');
  draw(9);
  assert.equal(page.activeElement, figure(), 'its name holds the numbers, and still it is the same figure');
  assert.equal(states.at(-1), 'gone');
  figure().dispatchEvent(new Event('focus')); // a browser says so by itself
  assert.equal(states.at(-1), '第 5 回合');
  figure().children[0].dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 5, clientY: 5 }));
  assert.equal(states.at(-1), '第 1 回合');
  letGo();
  assert.equal(states.at(-1), 'gone', 'also with the whole page');
  const count = states.length;
  draw(9);
  assert.equal(states.length, count, 'a bubble that is gone belongs to nothing');
});

test('a chart inside a link leaves the keyboard to the link, one that stands alone can be walked through', () => {
  const items = [{ label: '曉安', value: 3 }];
  const slots = [{ label: '第 1 回合', state: 'past', parts: items }];
  assert.deepEqual([miniBars(items, { label: '圖' }), track(slots, { label: '圖' })].map(({ tabIndex }) => tabIndex), [-1, -1]);
  assert.deepEqual([miniBars(items, { label: '圖', isAlone: true }), track(slots, { label: '圖', isAlone: true })].map(({ tabIndex }) => tabIndex), [0, 0]);
});
