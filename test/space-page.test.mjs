// A document keeps the same space until it leaves, including a late answer or a download.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { smallPage } from './small-page.mjs';

smallPage();
globalThis.location.search = '?space=study_1';
const { api } = await import('../public/js/api.mjs');

test('every request, including the last one on the way out, belongs to this tab', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    requests.push([path, init]);
    return Response.json({ ok: true });
  });
  await api.get('/overview');
  globalThis.location.search = '?space=daily';
  await api.patch('/spaces/study_1', { name: '山城' });
  await api.post('/residents', { name: '明' });
  await api.download('/aeon/export');
  assert.equal(requests.length, 4);
  for (const [path, { headers, cache }] of requests) {
    assert.equal(headers['x-aeon-space'], 'study_1', path);
    assert.equal(cache, 'no-store', path);
  }
});

test('starting over after a restore stays in the same study', async () => {
  const { startOver } = await import('../public/js/overlay.mjs');
  let go;
  globalThis.location.replace = (url) => { go = new URL(url, globalThis.location); };
  startOver('已還原');
  assert.equal(go.searchParams.get('space'), 'study_1');
});

test('only an address without a selection defaults to daily', async () => {
  for (const search of ['', '?space=', '?space=daily&space=study', '?space=%20daily']) {
    globalThis.location.search = search;
    const { spaceId } = await import(`../public/js/space.mjs?case=${encodeURIComponent(search)}`);
    assert.equal(spaceId === 'daily', search === '');
  }
});
