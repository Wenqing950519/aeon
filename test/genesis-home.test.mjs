import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameOf, openApp } from './whole-app.mjs';

test('a newly imported group is invited to explore together without a world or assignment', async () => {
  const { base, open, all } = await openApp();
  for (const name of ['Nell', 'Ivo']) await base.must('POST', '/api/residents', { name });
  await open('#/overview');
  const [cover] = all('.life-cover');
  assert.match(cover.textContent, /創世紀/);
  assert.match(cover.textContent, /2 位居民/);
  assert.equal(nameOf(all('.life-cover .btn-primary')[0]), '開始限時探索');
  assert.deepEqual((await base.must('GET', '/api/explorations')).sessions, []);
});
