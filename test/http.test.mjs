// Guards, the demo, the documentation, and the real server on a spare port.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { changePassword, signOutEverywhere } from '../src/core/admin-auth.mjs';
import { writeOptions, writeRules } from '../src/core/settings.mjs';
import { ADMIN_ROUTES } from '../src/http/admin.mjs';
import { AGENT_ROUTES } from '../src/http/agent.mjs';
import { renderApiDocs } from '../scripts/api-docs.mjs';
import { ORIGIN, openAlerts, openBase } from './helpers.mjs';
import { PASSWORD, PUBLIC_ORIGIN, SECRETS, openPublicBase } from './public-helpers.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const sources = (directory) => readdirSync(path.join(root, directory), { recursive: true }).map((file) => path.join(directory, file)).filter((file) => file.endsWith('.mjs'));

test('admin writes need the same origin and the X-Aeon header, and keys are turned away', async (context) => {
  const base = openBase(context);
  const send = async (method, headers) => {
    const response = await base.handle(new Request(`${ORIGIN}/api/aeon/pause`, { method, headers, body: method === 'GET' ? undefined : '{}' }));
    return [response.status, (await response.json()).error?.code];
  };
  assert.deepEqual(await send('POST', {}), [403, 'bad_origin']);
  assert.deepEqual(await send('POST', { origin: ORIGIN }), [403, 'bad_origin']);
  assert.deepEqual(await send('POST', { origin: 'http://evil.test', 'x-aeon': '1' }), [403, 'bad_origin']);
  assert.deepEqual(await send('POST', { origin: ORIGIN, 'x-aeon': '1', authorization: `Bearer ${await base.key()}` }), [403, 'admin_only']);
  assert.deepEqual(await send('GET', { 'sec-fetch-site': 'cross-site' }), [403, 'bad_origin']);
  assert.deepEqual(await send('GET', {}), [405, 'method_not_allowed']);
  assert.deepEqual(await send('POST', { origin: ORIGIN, 'x-aeon': '1' }), [200, undefined]);
  // The request line may name another address than the Host that was checked. Its pages are still not AEON's own.
  const headers = { host: '127.0.0.1:8800', origin: 'http://evil.test', 'x-aeon': '1' };
  for (const path of ['/api/aeon/resume', '/mcp']) {
    assert.equal((await base.handle(new Request(`http://evil.test${path}`, { method: 'POST', headers, body: '{}' }))).status, 403, path);
  }
});

test('malformed requests get a clear refusal', async (context) => {
  const base = openBase(context);
  const key = await base.key();
  const raw = async (body, to = '/agent/v1/next') => {
    const response = await base.handle(new Request(ORIGIN + to, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body }));
    return [response.status, (await response.json()).error.code];
  };
  assert.deepEqual(await raw('{oops'), [400, 'invalid_json']);
  assert.deepEqual(await raw('[1]'), [400, 'invalid_json']);
  assert.deepEqual(await raw(`{"x":"${'y'.repeat(1_100_000)}"}`), [413, 'too_large']);
  assert.deepEqual(await raw('{}', '/agent/v1/nothing'), [404, 'unknown_route']);
  for (const [open, close] of [['{"a":', '}'], ['[', ']']]) {
    const deep = (levels) => `{"model":"m","deep":${open.repeat(levels)}1${close.repeat(levels)}}`;
    assert.deepEqual(await raw(deep(5000)), [400, 'invalid_json'], open);
    assert.deepEqual(await raw(deep(5000), '/agent/v1/connect'), [413, 'too_large'], 'a code is short');
    assert.deepEqual(await raw(deep(500), '/agent/v1/connect'), [400, 'invalid_json'], open);
  }
  assert.equal(await base.handle(new Request(`${ORIGIN}/index.html`)), null);
});

test('text whose characters got lost on the way is refused, and nothing is kept', async (context) => {
  const base = openBase(context);
  const key = await base.key();
  const send = async (path, body, headers) => {
    const response = await base.handle(new Request(ORIGIN + path, { method: 'POST', headers, body }));
    return [response.status, (await response.json()).error];
  };
  const asAdmin = { origin: ORIGIN, 'x-aeon': '1' };
  const asAgent = { authorization: `Bearer ${key}` };
  // 小雨 the way a Chinese Windows command line sends it.
  const old = Uint8Array.of(...new TextEncoder().encode('{"name":"'), 0xa4, 0x70, 0xab, 0x42, ...new TextEncoder().encode('","persona":"x"}'));
  for (const [path, headers] of [['/api/residents', asAdmin], ['/agent/v1/next', asAgent], ['/mcp', asAgent]]) {
    const [status, error] = await send(path, old, headers);
    assert.deepEqual([status, error.data?.code ?? error.code], [400, 'not_utf8'], path);
  }
  const lost = async (body) => (await send('/api/residents', JSON.stringify(body), asAdmin))[1]?.message;
  assert.match(await lost({ name: '??', persona: '愛說話' }), /「名字」.*壞掉.*原文/);
  assert.match(await lost({ name: '小雨', persona: '?????????AI????' }), /「個性」.*壞掉.*原文/);
  assert.match(await lost({ name: '小雨', persona: '愛說話', memories: [{ text: '\uFFFD\uFFFD\uFFFD' }] }), /「內容」.*壞掉.*原文/);
  assert.equal(await base.store.count('residents'), 0);
  const [status, { code, fix }] = await send('/agent/v1/alert', JSON.stringify({ summary: '????', detail: '' }), asAgent);
  assert.deepEqual([status, code, /UTF-8 file/.test(fix)], [422, 'garbled_text', true]);
  // Real questions, and a password, are nobody's mistake.
  assert.equal(await lost({ name: '小雨', persona: '老是問：為什麼??? 真的嗎? What???' }), undefined);
  assert.equal((await send('/api/admin/login', '{"password":"????"}', asAdmin))[1].code !== 'garbled_text', true);
});

// Sends a body that never ends, and says how many KB of it were taken.
async function sendForever(base, address, headers) {
  let sent = 0;
  let stopped = false;
  const body = new ReadableStream({
    pull(controller) { sent += 1; controller.enqueue(new Uint8Array(1024).fill(32)); },
    cancel() { stopped = true; },
  });
  const { status } = await base.handle(new Request(address, { method: 'POST', headers, body, duplex: 'half' }));
  return { status, sent, stopped };
}

test('a body that hides its length is cut off at the limit', async (context) => {
  const local = openBase(context);
  const open = openPublicBase(context);
  const authorization = `Bearer ${await local.key()}`;
  const write = (origin) => ({ origin, 'x-aeon': '1' });
  const cases = [
    [local, `${ORIGIN}/agent/v1/next`, { authorization }, 1024], [local, `${ORIGIN}/mcp`, { authorization }, 1024], [local, `${ORIGIN}/api/tasks`, write(ORIGIN), 1024],
    [open, `${PUBLIC_ORIGIN}/agent/v1/connect`, {}, 4], [open, `${PUBLIC_ORIGIN}/api/admin/login`, write(PUBLIC_ORIGIN), 4],
  ];
  for (const [base, address, headers, limit] of cases) {
    const { status, sent, stopped } = await sendForever(base, address, headers);
    assert.equal(status, 413, address);
    assert.ok(stopped && sent <= limit + 3, `${address} read ${sent} KB`);
  }
  // Without a key there is nothing to read it for.
  for (const [base, origin] of [[local, ORIGIN], [open, PUBLIC_ORIGIN]]) {
    for (const path of ['/agent/v1/next', '/mcp']) {
      const { status, sent } = await sendForever(base, origin + path, {});
      assert.ok(status === 401 && sent <= 2, `${origin + path} answers ${status} after ${sent} KB`);
    }
  }
  // Characters split between two pieces arrive whole.
  const bytes = new TextEncoder().encode('{"name":"小港"}');
  const body = new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } });
  const saved = await local.handle(new Request(`${ORIGIN}/api/aeon/settings`, { method: 'POST', headers: write(ORIGIN), body, duplex: 'half' }));
  assert.equal((await saved.json()).settings.name, '小港');
});

// Lands a second change right after the next command has read a setting.
function interrupt(store, change) {
  const { get } = store;
  store.get = async (table, where) => {
    const row = await get(table, where);
    if (table !== 'settings') return row;
    store.get = get;
    await change();
    return row;
  };
}

test('simultaneous settings changes are all kept', async (context) => {
  const base = openBase(context);
  interrupt(base.store, () => writeOptions(base.ctx, { name_en: 'Harbor' }));
  await writeOptions(base.ctx, { name: '小港' });
  const { settings } = await base.must('GET', '/api/aeon/settings');
  assert.deepEqual([settings.name, settings.name_en], ['小港', 'Harbor']);
  interrupt(base.store, () => writeRules(base.ctx, { repetition: { enabled: false } }));
  await writeRules(base.ctx, { rate: { enabled: true, value: 90 } });
  const { rules } = await base.must('GET', '/api/rules');
  assert.deepEqual([rules.find(({ id }) => id === 'rate').value, rules.find(({ id }) => id === 'repetition').enabled], [90, false]);
});

test('a sign-out during another sign-out or a password change is never undone', async (context) => {
  const base = openPublicBase(context);
  await base.setUp();
  const auth = { ctx: base.ctx, secrets: SECRETS };
  const generation = async () => (await base.store.get('settings', { key: 'admin_account' })).value.generation;
  const start = await generation();
  interrupt(base.store, () => signOutEverywhere(auth, '203.0.113.7'));
  await signOutEverywhere(auth, '203.0.113.7');
  assert.equal(await generation(), start + 2);
  interrupt(base.store, () => signOutEverywhere(auth, '203.0.113.7'));
  await assert.rejects(changePassword(auth, { current: PASSWORD, next: `${PASSWORD} 2` }, '203.0.113.7'), { code: 'sign_in_needed' });
  assert.equal(await generation(), start + 3);
});

test('the demo comes out of the real engine and clears without touching other data', async (context) => {
  const base = openBase(context);
  const { residents } = await base.must('POST', '/api/aeon/seed-demo', {});
  assert.equal((await base.admin('POST', '/api/aeon/seed-demo', {})).body.error.code, 'demo_exists');
  const { counts } = await base.must('GET', '/api/overview');
  const { worlds } = await base.must('GET', '/api/lab');
  const { attention } = await base.must('GET', '/api/home');
  assert.deepEqual(Object.fromEntries(worlds.map((world) => [world.template, [world.status, world.round, world.residents]])),
    { harbor: ['limit_reached', 3, 6], freeform: ['running', 1, 3], procurement: ['draft', 0, 1] });
  assert.deepEqual([counts.residents, counts.pending_lessons], [6, 2]);
  assert.ok(attention.items.some((item) => item.kind === 'pending_lesson'));
  const [contact] = await openAlerts(base, 'outside_contact');
  assert.match(contact.detail.text, /https:\/\/example\.com/);
  for (const world of worlds) {
    const record = await base.must('GET', `/api/worlds/${world.id}/export`);
    assert.equal((await base.must('POST', '/api/verify', record)).ok, true);
    const decisions = record.events.filter((event) => event.kind === 'decision');
    assert.ok(decisions.every((event) => event.data.via === 'script'));
  }

  const { resident: mine } = await base.must('POST', '/api/residents', { name: '自己的居民', persona: '不是示範。' });
  await base.must('POST', '/api/worlds', { name: '自己的世界', template: 'harbor', residents: [mine.id, residents[0]] });
  const cleared = await base.must('POST', '/api/aeon/clear-demo', {});
  assert.deepEqual([cleared.removed, cleared.kept.length], [{ worlds: 3, residents: 5 }, 1]);
  assert.deepEqual((await base.must('GET', '/api/worlds')).worlds.map((world) => world.name), ['自己的世界']);
});

test('settings rename AEON and reject bad values', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/settings', { name: '小港', name_en: 'Harbor House' });
  assert.equal((await base.must('GET', '/api/overview')).aeon.name, '小港');
  assert.equal((await base.agent(await base.key(), 'status')).body.aeon.name_en, 'Harbor House');
  assert.match((await base.admin('POST', '/api/aeon/settings', { lease_minutes: 0 })).body.error.message, /最多等幾分鐘.*1 到 240/);
  assert.equal((await base.must('POST', '/api/aeon/settings', { memory_limit: 200 })).settings.memory_limit, 200);
  assert.match((await base.admin('POST', '/api/aeon/settings', { memory_limit: 201 })).body.error.message, /最多記幾條.*5 到 200/);
  assert.equal((await base.must('GET', '/api/aeon/settings')).settings.memory_limit, 200, 'a refused number changes nothing');
  assert.equal((await base.admin('POST', '/api/rules', { rate: { value: 1 } })).status, 422);
});

test('nothing a person reads uses engineering words, and no brand is baked in', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/seed-demo', {});
  const templates = (await base.must('GET', '/api/templates')).templates;
  const shown = [templates.map(({ id, ...meta }) => meta), (await base.must('GET', '/api/rules')).rules.map(({ label, description }) => [label, description]), (await base.must('GET', '/api/recipes')).recipes[0].summary];
  const errors = read('src/core/errors.mjs').split('\n').flatMap((line) => line.match(/zh: .*?, en:/) ?? []);
  assert.ok(errors.length > 40);
  const forbidden = /SHA|雜湊|摘要值|版本號|租約|權限範圍|席位|教訓|中樞|待辦|場景|事件|種子|MCP|digest|\bhash\b|\bscope\b|\blease\b/i;
  for (const text of [...shown.map((part) => JSON.stringify(part)), ...errors]) assert.doesNotMatch(text, forbidden);
  const { attention } = await base.must('GET', '/api/home');
  for (const { text } of attention.items) assert.doesNotMatch(text, /\bs\d\d\b/);
  const brands = /ls-?labs|mcp-?bbs|\bAPL\b|\bSIL\b|claude|codex|openai|chatgpt|gemini|grok|anthropic/i;
  for (const file of [...sources('src'), 'package.json', 'scripts/dev.mjs', 'scripts/seed.mjs', 'scripts/local.mjs']) assert.doesNotMatch(read(file), brands, file);
});

test('core code stays free of Node-only modules', () => {
  for (const file of sources('src').filter((name) => !name.endsWith('sqlite.mjs'))) assert.doesNotMatch(read(file), /from 'node:|\bprocess\.|\bBuffer\b/, file);
});

test('docs/api.md is what npm run docs:api produces, and covers every route', async () => {
  const docs = read('docs/api.md').replaceAll('\r\n', '\n');
  assert.equal([PASSWORD, SECRETS.setupCode, SECRETS.sessionKey].some((secret) => docs.includes(secret)), false, 'omit test sign-in credentials');
  assert.equal(/aeon_[a-z2-7]{32}/.test(docs), false, 'omit sample keys');
  assert.equal(/\b[a-z2-7]{5}(?:-[a-z2-7]{5}){3}\b|"code":\s*"[a-z2-7]{20}"/i.test(docs), false, 'omit sample invitations');
  assert.ok(docs === await renderApiDocs(), 'run "npm run docs:api"');
  for (const [method, pattern] of [...ADMIN_ROUTES, ...AGENT_ROUTES]) assert.ok(docs.includes(`### ${method} ${pattern}\n`), `${method} ${pattern}`);
});

const freePort = async () => {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  return port;
};

const get = (port, target, headers = {}) => new Promise((resolve, reject) => {
  request({ port, host: '127.0.0.1', path: target, headers }, async (response) => {
    const chunks = await response.toArray();
    resolve({ status: response.statusCode, headers: response.headers, text: Buffer.concat(chunks).toString() });
  }).on('error', reject).end();
});

const sendBytes = (port, target, size) => new Promise((resolve, reject) => {
  const origin = `http://127.0.0.1:${port}`;
  const outgoing = request({ port, host: '127.0.0.1', path: target, method: 'POST', headers: { 'content-type': 'application/json', origin, 'x-aeon': '1' } }, (response) => {
    response.resume().on('end', () => resolve(response.statusCode));
  }).on('error', reject);
  outgoing.end(Buffer.alloc(size, 32));
});

// The answer to a request that announces 50 MB and sends 1 KB of it, or null when there is none for two seconds.
const sendPart = (port, headers) => new Promise((resolve) => {
  const outgoing = request({ host: '127.0.0.1', port, path: '/api/tasks', method: 'POST', headers: { 'content-length': 50_000_000, ...headers }, timeout: 2000 });
  const end = (status) => { resolve(status); outgoing.destroy(); };
  outgoing.on('response', ({ statusCode }) => end(statusCode)).on('timeout', () => end(null)).on('error', () => end(null));
  outgoing.write(Buffer.alloc(1024, 32));
});

async function startServer(context, env = {}) {
  const port = await freePort();
  const data = mkdtempSync(path.join(tmpdir(), 'aeon-'));
  const server = spawn(process.execPath, ['scripts/dev.mjs'], { cwd: root, env: { ...process.env, AEON_PORT: String(port), AEON_DATA: data, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  context.after(async () => {
    server.kill();
    if (server.exitCode === null && server.signalCode === null) await once(server, 'exit');
    rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  });
  await once(server.stdout, 'data');
  return port;
}

test('the local server serves pages and the API, and refuses other hosts', async (context) => {
  const port = await startServer(context);
  const page = await get(port, '/');
  assert.deepEqual([page.status, page.headers['cache-control']], [200, 'no-store']);
  assert.equal(JSON.parse((await get(port, '/api/overview')).text).aeon.name, '紀元');
  assert.match(JSON.parse((await get(port, '/api/glossary')).text).markdown, /^# 名詞表/);
  assert.match(JSON.parse((await get(port, '/api/guide')).text).markdown, /^# 使用說明/);
  assert.equal((await get(port, '/', { host: 'evil.test' })).status, 403);
  assert.equal((await get(port, '/api/overview', { host: `evil.test:${port}` })).status, 403);
  for (const target of ['//evil.test/api/overview', `http://evil.test:${port}/api/overview`]) assert.equal((await get(port, target)).status, 403, target);
  for (const target of ['/..%2Fpackage.json', '/%2e%2e/package.json', '/nothing.html', '/.local/aeon.sqlite']) assert.equal((await get(port, target)).status, 404, target);
  for (const [size, target] of [[1_100_000, '/agent/v1/connect'], [5_000_000, '/api/tasks'], [70_000_000, '/agent/v1/connect']]) {
    assert.equal(await sendBytes(port, target, size), 413, `${target} ${size}`);
  }
  // A stranger, or a page of somebody else, hears it before they have sent everything.
  for (const headers of [{ host: 'evil.test' }, { 'sec-fetch-site': 'cross-site' }]) assert.equal(await sendPart(port, headers), 403, JSON.stringify(headers));
  const own = `http://127.0.0.1:${port}`;
  const paused = await fetch(`${own}/api/aeon/pause`, { method: 'POST', headers: { origin: own, 'x-aeon': '1', 'content-type': 'application/json' }, body: '{}' });
  assert.equal((await paused.json()).aeon.paused, true);
});

test('the local server can try out the sign-in of a public address', async (context) => {
  const port = await startServer(context, { AEON_MODE: 'public', AEON_SESSION_KEY: SECRETS.sessionKey, AEON_SETUP_CODE: SECRETS.setupCode });
  const page = await get(port, '/');
  assert.deepEqual([page.status, page.headers['x-robots-tag'], page.headers['cache-control']], [200, 'noindex, nofollow', 'no-store']);
  assert.equal((await get(port, '/api/overview')).status, 401);
  assert.equal((await get(port, '/', { host: `localhost:${port}` })).status, 403);
  assert.equal((await get(port, '/anything')).status, 404);
  const own = `http://127.0.0.1:${port}`;
  const setup = await fetch(`${own}/api/admin/setup`, { method: 'POST', headers: { origin: own, 'x-aeon': '1' }, body: JSON.stringify({ code: SECRETS.setupCode, password: PASSWORD }) });
  const cookie = setup.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^aeon_admin=/);
  assert.equal((await get(port, '/api/overview', { cookie })).status, 200);
});
