// The Worker as it will be deployed: wrangler.jsonc, public/ and src/worker.mjs inside workerd.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { splitStatements } from '../scripts/split-spaces.mjs';
import { withPublicHeaders } from '../src/http/respond.mjs';
import { systemRandom } from '../src/core/random.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { openBase } from './helpers.mjs';
import { connection, identify, successful } from './life-helpers.mjs';
import { startWorker } from './worker-runtime.mjs';

const AEON_HOST = 'aeon.lisheng.cv';
const ORIGIN = `https://${AEON_HOST}`;
const SETTINGS = { AEON_HOST, AEON_SESSION_KEY: 'test-session-key-test-session-key-test', AEON_SETUP_CODE: 'test-setup-code-test-setup-code-test' };
const PASSWORD = 'a long password for tests';
const PAGE = /<html/i;

const server = await startWorker(SETTINGS);
after(() => server.stop());

const get = (path, headers = {}, origin = ORIGIN) => server.fetch(origin + path, { headers });

const post = (path, body, headers = {}, target = server) =>
  target.fetch(ORIGIN + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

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

const signedIn = new WeakMap();
async function administrator(target = server) {
  if (signedIn.has(target)) return signedIn.get(target);
  const admin = { origin: ORIGIN, 'x-aeon': '1' };
  const setup = await post('/api/admin/setup', { code: SETTINGS.AEON_SETUP_CODE, password: PASSWORD }, admin, target);
  assert.equal(setup.status, 200, await setup.text());
  [admin.cookie] = setup.headers.get('set-cookie').split(';');
  signedIn.set(target, admin);
  return admin;
}

test('a task goes all the way from the first setup to a settled round', async () => {
  const admin = await administrator();
  const command = (path, body) => read(post(path, body, admin));

  const { resident } = await command('/api/residents', { name: '小舟', persona: '第一位雲端居民。' });
  const { world } = await command('/api/worlds', { name: '雲端港口', template: 'harbor', residents: [resident.id], max_rounds: 1 });
  await command(`/api/worlds/${world.id}/start`, {});
  const { secret } = await command('/api/keys', { label: '測試', scope: { type: 'all' } });

  const agent = { authorization: `Bearer ${secret}`, 'cf-connecting-ip': '203.0.113.9' };
  const { task } = await read(post('/agent/v1/next', {}, agent));
  assert.equal((await read(post('/agent/v1/act', { task_id: task.id, action: { kind: 'buy', quantity: 1 } }, agent))).done, true);
  assert.equal((await read(post('/agent/v1/next', {}, agent))).task, null);

  const { counts, worlds: [shown], recent } = await read(get('/api/lab', admin));
  assert.deepEqual([counts.tasks.done, shown.status, shown.progress.rounds], [1, 'limit_reached', [[1, 1, 1, 0, 0]]]);
  assert.deepEqual([recent.some(({ kind }) => kind === 'limit_reached'), recent.some(({ who }) => who === 'ai')], [true, true]);
  const record = await read(get(`/api/worlds/${world.id}/export`, admin));
  assert.equal((await command('/api/verify', record)).ok, true);
  assert.match((await read(get('/api/guide', admin))).markdown, /^# /);
  assert.match((await read(get('/api/glossary', admin))).markdown, /^# /);
});

test('the bundled Worker hosts a private journal, a real MCP to HTTP handoff and an isolated study', async () => {
  const admin = await administrator();
  const command = (path, body) => read(post(path, body, admin));
  for (const path of ['/js/pages/life.mjs', '/css/pages/life.css', '/js/pages/life-start.mjs', '/js/pages/chat-visit.mjs', '/islands/art/islands.webp']) {
    const asset = await get(path);
    assert.equal(asset.status, 200, path);
    assert.ok((await asset.arrayBuffer()).byteLength > 100);
  }
  const { resident: { id } } = await command('/api/residents', { name: '水青' });
  const path = `/api/residents/${id}`;
  for (const suffix of ['/life', '/snapshots']) assert.equal((await get(path + suffix)).status, 401);
  await command('/api/life', { residents: [id], enabled: true, grant: 4 });
  const key = async (label, scope = { type: 'life', resident_id: id }) => {
    const { secret } = await command('/api/keys', { label, scope });
    return { authorization: `Bearer ${secret}`, 'cf-connecting-ip': '203.0.113.8' };
  };
  const initial = await key('first');
  const later = await key('second');
  const init = { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'morning', version: '1' } };
  const started = await read(post('/mcp', { jsonrpc: '2.0', id: 'init', method: 'initialize', params: init },
    { ...initial, accept: 'application/json, text/event-stream' }));
  assert.equal(started.result.protocolVersion, init.protocolVersion);
  const mcp = async (name, args) => {
    const body = { jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name, arguments: args } };
    const headers = { ...initial, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' };
    const { result } = await read(post('/mcp', body, headers));
    assert.equal(result.isError, false);
    return result.structuredContent;
  };
  const visit = await mcp('life_next', { request_id: 'one', max_steps: 1 });
  const prepared = await mcp('life_prepare', { ...identify(visit), kind: 'read', action_id: 'one', intent: '週末有人嗎？', reason: '先看公告。', source: 'roster' });
  const first = await mcp('life_commit', { ...identify(prepared), action_id: 'one', result: { open_question: '平日能寄放嗎？' } });
  await mcp('life_yield', identify(first));
  const follow = (op, data) => read(post(`/agent/v1/life_${op}`, data, later));
  const next = await follow('next', { request_id: 'two', max_steps: 1, client: 'evening' });
  assert.deepEqual([next.resident_id, next.open_question, next.remaining], [id, '平日能寄放嗎？', 3]);
  const chosen = await follow('prepare', { ...identify(next), kind: 'read', action_id: 'two', intent: '寄放在哪裡？', reason: '看到收件服務。', source: 'dropbox' });
  const second = await follow('commit', { ...identify(chosen), action_id: 'two', result: {} });
  await follow('yield', identify(second));
  const details = () => read(get(path + '/life', admin));
  const before = await details();
  assert.deepEqual(before.actions.map((item) => item.result.environment.client), ['evening', 'morning']);
  const { snapshot } = await command(path + '/snapshots', {});
  const research = { condition: 'no_preferences', snapshots: { [id]: snapshot.id } };
  const { world } = await command('/api/worlds', { name: '對照', template: 'harbor', residents: [id], max_rounds: 1, research });
  await command(`/api/worlds/${world.id}/start`, {});
  const lab = await key('lab', { type: 'world', world_id: world.id });
  const { task } = await read(post('/agent/v1/next', {}, lab));
  assert.equal((await read(post('/agent/v1/act', { task_id: task.id, action: { kind: 'buy', quantity: 1 } }, lab))).done, true);
  assert.deepEqual(await details(), before);
  const { branches } = await read(get(path + '/snapshots', admin));
  assert.equal(branches[0].decisions, 1);
  const { keys } = await read(get('/api/keys', admin));
  assert.equal(keys.find((row) => row.label === 'first').life_recent[0].title, '志工排班表');
});

function local(t) {
  const base = openBase(t, openSqliteStore(':memory:'));
  base.ctx.random = systemRandom;
  base.clock.now = Date.now();
  return base;
}

test('an interrupted read moves from local SQLite to bundled Worker D1 and back without a second charge', async (t) => {
  const from = local(t);
  const { resident: { id } } = await from.must('POST', '/api/residents', { name: '芒草' });
  const scope = { type: 'life', resident_id: id };
  const path = `/api/residents/${id}`;
  await from.must('POST', '/api/life', { residents: [id], enabled: true, grant: 5 });
  const previous = await from.key(scope);
  const before = connection(from, previous, 'before');
  const step = await before.read(await successful(before.next()), 'mon', 'roster', { open_question: '平日可以寄放嗎？' });
  await successful(before.prepare(step, 'tue', 'dropbox'));
  const backup = await from.must('GET', '/api/aeon/export');
  assert.equal(backup.tables.lives[0].owner, null);

  const worker = await startWorker(SETTINGS);
  t.after(() => worker.stop());
  const admin = await administrator(worker);
  const save = (route, input) => read(post(route, input, admin, worker));
  const load = (route) => read(worker.fetch(ORIGIN + route, { headers: admin }));
  // Setting up this Worker already left a record. Replacing it must be an explicit decision.
  const firstLog = (await load('/api/aeon/export')).tables.events;
  assert.deepEqual(firstLog.map(({ kind }) => kind), ['admin_set_up']);
  const refused = await read(post('/api/aeon/import', { backup }, admin, worker), 409);
  assert.equal(refused.error.code, 'aeon_not_empty');
  assert.deepEqual((await load('/api/aeon/export')).tables.events, firstLog);
  assert.equal((await save('/api/verify', backup)).replaces, true);
  await save('/api/aeon/import', { backup, replace: true });
  assert.equal((await load('/api/life')).residents[0].status, 'unconfirmed');
  const former = { authorization: `Bearer ${previous}` };
  assert.equal((await post('/agent/v1/life_next', { request_id: 'other' }, former, worker)).status, 401);
  const { secret } = await save('/api/keys', { label: 'middle', scope });
  const resume = (op, input) => read(post('/agent/v1/life_' + op, { ...input, client: 'middle', model: 'offline' }, {
    authorization: `Bearer ${secret}`,
  }, worker));
  const pending = await resume('next', { request_id: 'wed', max_steps: 1 });
  assert.deepEqual([pending.pending.action_id, pending.remaining, pending.read_counts.roster], ['tue', 3, 1]);
  const ready = await resume('prepare', { ...identify(pending), action_id: pending.pending.action_id, resume: true });
  assert.equal(ready.attempts, 2);
  const payload = { ...identify(ready), action_id: ready.action_id, result: { open_question: '星期六才能修好嗎？' } };
  const confirmed = await resume('commit', payload);
  assert.equal(confirmed.remaining, 3);
  assert.equal((await resume('commit', payload)).replayed, true);
  const { snapshot } = await save(path + '/snapshots', { revision: confirmed.revision });
  await save(path + '/comparisons', { snapshot_id: snapshot.id, seed: 11 });
  const back = await load('/api/aeon/export');
  assert.ok(!JSON.stringify(back).includes(secret) && !JSON.stringify(back).includes(previous));
  assert.equal(back.tables.research_copies.length, 3);
  assert.ok(back.tables.settings.every((item) => !item.key.startsWith('admin_')));

  const dest = local(t);
  await dest.must('POST', '/api/aeon/import', { backup: back });
  assert.equal((await dest.agent(secret, 'status')).status, 401);
  const next = connection(dest, await dest.key(scope), 'new');
  const arrived = await successful(next.next());
  assert.deepEqual([arrived.resident_id, arrived.revision, arrived.remaining, arrived.pending], [id, 4, 3, null]);
  assert.equal(arrived.open_question, payload.result.open_question);
  assert.deepEqual(arrived.evidence.map((a) => a.action_id), ['tue', 'mon']);
  const latest = await next.read(arrived, 'thu', 'radio');
  assert.equal(latest.remaining, 2);
  const history = await dest.must('GET', path + '/life');
  assert.equal(history.actions[1].decision.origin.client, 'before');
  assert.equal(history.actions[1].result.environment.client, 'middle');
  assert.equal((await dest.must('GET', path + '/snapshots')).branches.length, 3);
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

test('the scheduled Worker settles only the separate daily population while nobody is online', async (t) => {
  const target = await startWorker(SETTINGS);
  t.after(() => target.stop());
  const { DB } = target;
  const admin = await administrator(target);
  await read(post('/api/residents', { name: '既有居民' }, admin, target));
  await DB.batch(splitStatements().map((sql) => DB.prepare(sql)));
  const headers = { ...admin, 'x-aeon-space': 'daily' };
  const home = async (space) => read(target.fetch(ORIGIN + '/api/home', { headers: { ...headers, 'x-aeon-space': space } }));
  assert.equal((await home('legacy')).residents.total, 1);
  assert.equal((await home('daily')).residents.total, 0);
  const { resident } = await read(post('/api/residents', { name: '新居民' }, headers, target));
  const request = { resident_ids: [resident.id], minutes: 30, grant: 2 };
  const { session } = await read(post('/api/explorations', request, headers, target));
  const key = 'explore:' + session.id;
  const inspect = () => DB.prepare('SELECT value FROM daily_settings WHERE key=?').bind(key).first('value').then(JSON.parse);
  const expiration = new Date(Date.now() - 60_000).toISOString();
  await DB.prepare("UPDATE daily_settings SET value=json_set(value,'$.expires_at',?) WHERE key=?").bind(expiration, key).run();
  assert.equal((await inspect()).ended_at, null);
  await target.scheduled();
  const ended = await inspect();
  assert.equal(ended.reason, 'never_started');
  await target.scheduled();
  assert.deepEqual(await inspect(), ended);
  assert.equal((await home('legacy')).residents.latest[0].name, '既有居民');
  assert.equal((await target.fetch(ORIGIN + '/api/explorations/' + session.id)).status, 401);
});
