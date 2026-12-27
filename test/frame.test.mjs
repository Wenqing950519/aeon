// The frame around the pages: modules, addresses, the keys that scroll, and the last visit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { matchRoute, readAddress, writeAddress } from '../public/js/route.mjs';
import { nextVisit } from '../public/js/last-visit.mjs';
import { moveOf } from '../public/js/scrolling.mjs';

// One missing name would leave every page blank, and nothing else notices it before a browser does.
test('every module of the pages finds the modules and the names it asks for', async () => {
  const { errors, metafile } = await build({ entryPoints: ['public/js/app.mjs'], bundle: true, write: false, metafile: true, format: 'esm', target: 'esnext', logLevel: 'silent' });
  assert.deepEqual(errors, []);
  assert.ok(Object.keys(metafile.inputs).length > 80);
});

test('an address leads to its page, and one that was cut off leads to none instead of stopping the program', () => {
  assert.deepEqual(readAddress(''), { path: '/overview', query: {} });
  assert.deepEqual(readAddress('#/'), { path: '/overview', query: {} });
  assert.deepEqual(readAddress('#/residents/res_1?tab=lab'), { path: '/residents/res_1', query: { tab: 'lab' } });
  assert.deepEqual(matchRoute('/residents/:id', '/residents/%E6%98%A5'), { id: '春' });
  assert.equal(matchRoute('/residents/:id', '/residents/%E6%98'), null);
  assert.equal(matchRoute('/residents/:id', '/residents/'), null);
  assert.equal(matchRoute('/residents/:id', '/worlds/res_1'), null);
  assert.equal(writeAddress('/lab', { compare: 1, see: null, who: '' }), '#/lab?compare=1');
});

test('the scrolling keys say where to go, and leave every shortcut of the browser alone', () => {
  assert.deepEqual(moveOf({ key: 'PageDown' }), { by: 'page', way: 1 });
  assert.deepEqual(moveOf({ key: ' ' }), { by: 'page', way: 1 });
  assert.deepEqual(moveOf({ key: ' ', shiftKey: true }), { by: 'page', way: -1 });
  assert.deepEqual(moveOf({ key: 'End' }), { to: 'end', way: 1 });
  assert.deepEqual(moveOf({ key: 'Home' }), { to: 'start', way: -1 });
  assert.deepEqual(moveOf({ key: 'ArrowUp' }), { by: 'line', way: -1 });
  for (const event of [{ key: 'a' }, { key: 'toString' }, { key: 'End', ctrlKey: true }, { key: 'ArrowDown', altKey: true }, { key: 'End', shiftKey: true }, { key: 'ArrowUp', metaKey: true }]) assert.equal(moveOf(event), null);
});

test('a visit ends after half an hour without a look, and only then the news since then is new', () => {
  const minute = 60_000;
  const first = nextVisit({}, 100 * minute);
  assert.deepEqual(first, { since: null, seen: 100 * minute });
  const still = nextVisit(first, 129 * minute);
  assert.deepEqual(still, { since: null, seen: 129 * minute });
  const back = nextVisit(still, 200 * minute);
  assert.deepEqual(back, { since: 129 * minute, seen: 200 * minute });
  assert.deepEqual(nextVisit(back, 201 * minute), { since: 129 * minute, seen: 201 * minute });
});
