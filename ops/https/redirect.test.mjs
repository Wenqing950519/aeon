// Run independently of the AEON application. This route never receives the database or serves a login form.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { URL, Request } = globalThis;

const host = 'aeon.lisheng.cv';
const config = () => JSON.parse(readFileSync(new URL('./wrangler.json', import.meta.url), 'utf8'));

test('only plain HTTP on the AEON host goes to the redirect service', () => {
  const settings = config();
  assert.equal(settings.name, 'aeon-http-redirect');
  assert.equal(settings.main, 'redirect.mjs');
  assert.deepEqual(settings.routes, [{ pattern: 'http://' + host + '/*', zone_name: 'lisheng.cv' }]);
  assert.equal(settings.workers_dev, false);
  assert.equal(settings.preview_urls, false);
  assert.deepEqual(Object.keys(settings).sort(),
    ['compatibility_date', 'main', 'name', 'observability', 'preview_urls', 'routes', 'workers_dev']);
});

test('redirect to the same path and query, preserving the request method', async () => {
  const { default: worker } = await import('./redirect.mjs');
  for (const [method, path] of [['GET', '/'], ['HEAD', '/kit/aeon.py'], ['GET', '/a%20b?q=1&x=2'], ['POST', '/api/overview'], ['GET', '//guide']]) {
    const response = await worker.fetch(new Request('http://' + host + path, { method }));
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), 'https://' + host + path);
    assert.equal(await response.text(), '');
  }
});

test('HTTPS and other hosts never enter a redirect loop', async () => {
  const { default: worker } = await import('./redirect.mjs');
  for (const address of ['https://' + host, 'http://example.invalid', 'http://' + host + ':8080']) {
    const response = await worker.fetch(new Request(address));
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('location'), null);
  }
});
