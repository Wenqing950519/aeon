// The Worker as it will be deployed: wrangler.jsonc, public/ and src/worker.mjs inside workerd.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { withPublicHeaders } from '../src/http/respond.mjs';
import { startWorker } from './worker-runtime.mjs';

const AEON_HOST = 'aeon.lisheng.cv';
const ORIGIN = `https://${AEON_HOST}`;
const SETTINGS = { AEON_HOST, AEON_SESSION_KEY: 'test-session-key-test-session-key-test', AEON_SETUP_CODE: 'test-setup-code-test-setup-code-test' };
const PASSWORD = 'a long password for tests';
const PAGE = /<html/i;

const server = await startWorker(SETTINGS);
after(() => server.stop());

const get = (path, headers = {}, origin = ORIGIN) => server.fetch(origin + path, { headers });

const post = (path, body, headers = {}) =>
  server.fetch(ORIGIN + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function read(answer, status = 200) {
  const text = await (await answer).text();
  assert.equal((await answer).status, status, text);
  return JSON.parse(text);
}

const assertHeaders = (response, path) => {
  for (const [name, value] of withPublicHeaders(new Response(null), '/').headers) assert.equal(response.headers.get(name), value, `${path} ${name}`);
};

test('files come from public/ with the public headers, internal ones do not', async () => {
  for (const [path, type] of [['/', 'text/html'], ['/js/app.mjs', 'text/javascript'], ['/robots.txt', 'text/plain']]) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get('content-type'), new RegExp(type), path);
    assertHeaders(response, path);
  }
  assert.equal(await (await get('/robots.txt')).text(), 'User-agent: *\nDisallow: /\n');
  for (const path of ['/README.md', '/board-preview.html', '/board-preview', '/js/templates/preview.mjs', '/_headers', '/.assetsignore']) {
    assert.equal((await get(path)).status, 404, path);
  }
});

test('an unknown path is a 404 and never the dashboard', async () => {
  const wellKnown = ['oauth-protected-resource', 'oauth-protected-resource/mcp', 'oauth-authorization-server'].map((name) => `/.well-known/${name}`);
  for (const path of [...wellKnown, '/nothing', '/nothing.html', '/js/nothing.mjs', '/kit/nothing.py', '/deep/er/path']) {
    const response = await get(path, { accept: 'text/html', 'sec-fetch-mode': 'navigate' });
    assert.equal(response.status, 404, path);
    assert.doesNotMatch(await response.text(), PAGE, path);
    assertHeaders(response, path);
  }
});

test('only the public host is served, and only signed-in admins get data', async () => {
  assert.equal((await get('/agent/v1/guide', {}, 'https://other.example.com')).status, 403);
  assert.equal((await get('/api/overview')).status, 401);
  assert.equal((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  assert.match(await (await get('/kit/aeon.py')).text(), /python/i);
  assert.match(await (await get('/kit/AGENTS.md')).text(), /AEON/);
});

test('a task goes all the way from the first setup to a settled round', async () => {
  const admin = { origin: ORIGIN, 'x-aeon': '1' };
  const setup = await post('/api/admin/setup', { code: SETTINGS.AEON_SETUP_CODE, password: PASSWORD }, admin);
  assert.equal(setup.status, 200, await setup.text());
  [admin.cookie] = setup.headers.get('set-cookie').split(';');
  const command = (path, body) => read(post(path, body, admin));

  const { resident } = await command('/api/residents', { name: '小舟', persona: '第一位雲端居民。' });
  const { world } = await command('/api/worlds', { name: '雲端港口', template: 'harbor', residents: [resident.id], max_rounds: 1 });
  await command(`/api/worlds/${world.id}/start`, {});
  const { secret } = await command('/api/keys', { label: '測試', scope: { type: 'all' } });

  const agent = { authorization: `Bearer ${secret}`, 'cf-connecting-ip': '203.0.113.9' };
  const { task } = await read(post('/agent/v1/next', {}, agent));
  assert.equal((await read(post('/agent/v1/act', { task_id: task.id, action: { kind: 'buy', quantity: 1 } }, agent))).done, true);
  assert.equal((await read(post('/agent/v1/next', {}, agent))).task, null);

  const overview = await read(get('/api/overview', admin));
  assert.deepEqual([overview.counts.tasks.done, overview.worlds[0].status, overview.worlds[0].round], [1, 'limit_reached', 1]);
  const record = await read(get(`/api/worlds/${world.id}/export`, admin));
  assert.equal((await command('/api/verify', record)).ok, true);
  assert.match((await read(get('/api/guide', admin))).markdown, /^# /);
  assert.match((await read(get('/api/glossary', admin))).markdown, /^# /);
});

test('strangers are slowed down by the platform, not by the database', async () => {
  const knock = () => post('/agent/v1/next', {}, { authorization: 'Bearer aeon_wrong' });
  const statuses = [];
  for (let count = 0; count < 40; count += 1) statuses.push((await knock()).status);
  assert.deepEqual([...new Set(statuses)].sort(), [401, 429]);
  const { results } = await server.DB.prepare("SELECT key FROM settings WHERE key = 'admin_strangers'").all();
  assert.deepEqual(results, []);
});

test('without its host or a secret the Worker answers 500 and nothing else', async () => {
  for (const missing of Object.keys(SETTINGS)) {
    const broken = await startWorker(Object.fromEntries(Object.entries(SETTINGS).filter(([name]) => name !== missing)));
    for (const path of ['/api/overview', '/api/admin/session', '/agent/v1/guide', '/mcp', '/kit/AGENTS.md', '/.well-known/x', '/nothing', '/nothing.html']) {
      const response = await broken.fetch(ORIGIN + path);
      assert.deepEqual([response.status, await response.text()], [500, '紀元還沒有設定完成。'], `${missing} ${path}`);
    }
    await broken.stop();
  }
});
