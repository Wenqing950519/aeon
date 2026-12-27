// The files under /kit/ that anyone may download.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createHandler } from '../src/http/handler.mjs';
import { ORIGIN, openBase } from './helpers.mjs';

const readKit = (name) => readFile(new URL(`../kit/${name}`, import.meta.url), 'utf8');
const FILES = ['aeon.py', 'runner.py', 'AGENTS.md', 'README.md'];

const fetcher = (options) => {
  const handle = createHandler({ isAdmin: () => false, ...options });
  return (path, method = 'GET') => handle(new Request(ORIGIN + path, { method }));
};

test('the kit is public, plain text, and holds no key or brand', async () => {
  const get = fetcher({ readKit });
  for (const name of FILES) {
    const response = await get(`/kit/${name}`);
    assert.equal(response.status, 200, name);
    assert.match(response.headers.get('content-type'), /^text\/(plain|markdown); charset=utf-8$/);
    const text = await response.text();
    assert.doesNotMatch(text, /aeon_[a-z2-7]{32}|ls-?labs|\bAPL\b|\bSIL\b/i, name);
  }
});

test('nothing else in the folder, or outside it, can be read', async () => {
  const get = fetcher({ readKit });
  for (const path of ['/kit/', '/kit/clients.json', '/kit/general.json', '/kit/tests/fakes.py', '/kit/..%2Fpackage.json', '/kit/constructor']) assert.equal((await get(path)).status, 404, path);
  assert.equal((await get('/kit/aeon.py', 'POST')).status, 405);
});

test('without a file reader the kit is absent and the recipes still work', async (context) => {
  assert.equal((await fetcher({})('/kit/aeon.py')).status, 404);
  const { recipes } = await openBase(context).must('GET', '/api/recipes');
  assert.deepEqual(recipes.slice(0, 4).map((recipe) => recipe.surface), ['paste', 'prompt', 'mcp', 'runner']);
});
