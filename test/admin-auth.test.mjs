// Public mode: the admin's sign-in, the limits on guessing, and what stays open without it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callerOf, changePassword, signOutEverywhere } from '../src/core/admin-auth.mjs';
import { revokeKey } from '../src/core/keys.mjs';
import { ADMIN_ROUTES, OPEN_ROUTES } from '../src/http/admin.mjs';
import { createHandler } from '../src/http/handler.mjs';
import { openBase, reprint } from './helpers.mjs';
import { HOST, PASSWORD, PUBLIC_ORIGIN, SECRETS, openPublicBase, publicOptions } from './public-helpers.mjs';

const NEXT_PASSWORD = 'another long password';
const outcome = ({ status, body }) => [status, body?.error?.code ?? 'ok'];
const logOf = async (base) => (await base.store.list('events', { where: { world_id: '_aeon' } })).filter(({ kind }) => kind.startsWith('admin_')).map(({ kind, data }) => [kind, data]);
const isIn = async (base, cookie = base.browser.cookie) => (await base.admin('GET', '/api/admin/session', undefined, { cookie })).body.signed_in;
const refusalOf = async (base, cookie) => (await base.admin('GET', '/api/overview', undefined, { cookie })).body.error?.code;

async function openSetUp(context, overrides) {
  const base = openPublicBase(context, overrides);
  assert.equal((await base.setUp()).status, 200);
  return base;
}

test('public mode refuses to start without everything it needs', (context) => {
  const { ctx } = openBase(context);
  const options = publicOptions(ctx);
  const start = (changes) => () => createHandler({ ...options, ...changes });
  assert.doesNotThrow(start({}));
  for (const secrets of [undefined, {}, { ...SECRETS, sessionKey: undefined }, { ...SECRETS, setupCode: '' }, { ...SECRETS, sessionKey: 'x'.repeat(31) }]) {
    assert.throws(start({ secrets }), /at least 32 characters/);
  }
  assert.throws(start({ secrets: { sessionKey: SECRETS.setupCode, setupCode: SECRETS.setupCode } }), (error) => /different/.test(error.message) && !error.message.includes(SECRETS.setupCode));
  assert.throws(start({ publicHost: '' }), /publicHost/);
  assert.throws(start({ clientAddress: undefined }), /clientAddress/);
  assert.throws(start({ mode: 'Public' }), /Unknown mode/);
});

test('the first setup needs the code and a long password, and works once', async (context) => {
  const base = openPublicBase(context);
  const session = async () => (await base.admin('GET', '/api/admin/session')).body;
  assert.deepEqual(await session(), { mode: 'public', setup_needed: true, signed_in: false });
  assert.deepEqual(outcome(await base.signIn()), [409, 'setup_needed']);
  const short = await base.setUp({ password: '12345678901' });
  assert.deepEqual([outcome(short), /至少要 12 個字/.test(short.body.error.message)], [[422, 'password_length'], true]);
  assert.deepEqual(outcome(await base.setUp({ password: undefined })), [422, 'password_length']);
  assert.deepEqual(outcome(await base.setUp({ password: 'x'.repeat(201) })), [422, 'password_length']);
  assert.deepEqual(outcome(await base.setUp({ code: `${SECRETS.setupCode}x` })), [403, 'wrong_code']);
  assert.deepEqual(outcome(await base.setUp({ code: { length: 40 } })), [403, 'wrong_code']);
  assert.deepEqual(await session(), { mode: 'public', setup_needed: true, signed_in: false });

  const done = await base.setUp({ code: `${SECRETS.setupCode}\n` });
  assert.deepEqual([done.status, done.body], [200, { mode: 'public', setup_needed: false, signed_in: true }]);
  assert.match(done.headers.get('set-cookie'), /^__Host-aeon_admin=\d+\.\d+\.[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=604800; Secure$/);
  assert.deepEqual(await session(), { mode: 'public', setup_needed: false, signed_in: true });
  assert.deepEqual(outcome(await base.admin('GET', '/api/overview')), [200, 'ok']);
  for (const extra of [{}, { code: 'wrong' }, { password: 'short' }]) assert.deepEqual(outcome(await base.setUp(extra)), [409, 'setup_done']);

  const { value } = await base.store.get('settings', { key: 'admin_account' });
  assert.deepEqual([value.iterations, value.salt.length, value.hash.length], [100_000, 32, 64]);
  assert.ok(!JSON.stringify(value).includes(PASSWORD));
});

test('two first setups at the same moment leave one admin', async (context) => {
  const base = openPublicBase(context);
  const answers = await Promise.all([base.setUp(), base.setUp({ password: NEXT_PASSWORD })]);
  assert.deepEqual(answers.map(outcome).sort(), [[200, 'ok'], [409, 'setup_done']]);
});

test('signing in, expiry, and signing out everywhere', async (context) => {
  const base = await openSetUp(context);
  assert.deepEqual(outcome(await base.signIn('not the password')), [403, 'wrong_password']);
  assert.deepEqual(outcome(await base.signIn(['a'])), [403, 'wrong_password']);
  assert.equal((await base.signIn()).status, 200);
  const first = base.browser.cookie;
  base.clock.minutes(7 * 24 * 60 - 1);
  assert.equal(await isIn(base, first), true);
  base.clock.minutes(1);
  assert.equal(await isIn(base, first), false);
  assert.deepEqual(outcome(await base.admin('GET', '/api/overview')), [401, 'sign_in_needed']);

  await base.signIn();
  const laptop = base.browser.cookie;
  base.clock.minutes(1);
  await base.signIn();
  const phone = base.browser.cookie;
  const out = await base.admin('POST', '/api/admin/logout');
  assert.deepEqual([out.status, out.body.signed_in], [200, false]);
  assert.match(out.headers.get('set-cookie'), /^__Host-aeon_admin=; .*Max-Age=0; Secure$/);
  assert.deepEqual([await isIn(base, laptop), await isIn(base, phone)], [false, false]);
  // A page keeps half written work when its time ran out. It keeps nothing when somebody signed out on purpose.
  assert.deepEqual([await refusalOf(base, laptop), await refusalOf(base, phone), await refusalOf(base, first)], ['signed_out', 'signed_out', 'sign_in_needed']);
});

test('a cookie that was changed or signed with another key is worth nothing', async (context) => {
  const base = await openSetUp(context);
  const [name, value] = base.browser.cookie.split('=');
  const [expires, generation, signed] = value.split('.');
  const flipped = signed.replace(/.$/, (last) => (last === '0' ? '1' : '0'));
  const forged = [`${Number(expires) + 1}.${generation}.${signed}`, `${expires}.${Number(generation) + 1}.${signed}`, `${expires}.${generation}.${flipped}`, `${value}.x`, `${expires}.${generation}`, `${expires}.${generation}.`, '..', ''];
  for (const wrong of forged) assert.deepEqual([await isIn(base, `${name}=${wrong}`), await refusalOf(base, `${name}=${wrong}`)], [false, 'sign_in_needed'], wrong);
  assert.equal(await isIn(base, `other=1; ${name}=${value}`), true);
  assert.equal(await isIn(base, `not_${name}=${value}`), false);
  // A stray cookie is passed over, and the name another site could plant does not count on https.
  assert.equal(await isIn(base, `${name}=junk; aeon_admin=junk; ${name}=${value}`), true);
  // Looking at one takes work, so of the thousand a stranger may send only the first few are looked at.
  const many = `${name}=junk; `.repeat(1000);
  assert.equal(await isIn(base, `${many}${name}=${value}`), false);
  assert.equal(await isIn(base, `aeon_admin=${value}`), false);
  const rekeyed = createHandler({ ...publicOptions(base.ctx), secrets: { ...SECRETS, sessionKey: 'k'.repeat(40) } });
  assert.equal((await rekeyed(new Request(`${PUBLIC_ORIGIN}/api/overview`, { headers: { cookie: base.browser.cookie } }))).status, 401);
});

test('changing the password signs out every other browser', async (context) => {
  const base = await openSetUp(context);
  const old = base.browser.cookie;
  const change = (body) => base.admin('POST', '/api/admin/password', body);
  assert.deepEqual(outcome(await change({ current: 'not the password', next: NEXT_PASSWORD })), [403, 'wrong_password']);
  assert.deepEqual(outcome(await change({ current: PASSWORD, next: 'short' })), [422, 'password_length']);
  assert.deepEqual(outcome(await change({ current: PASSWORD, next: NEXT_PASSWORD })), [200, 'ok']);
  assert.deepEqual([await isIn(base), await isIn(base, old), await refusalOf(base, old)], [true, false, 'signed_out']);
  assert.deepEqual(outcome(await base.signIn()), [403, 'wrong_password']);
  assert.deepEqual(outcome(await base.signIn(NEXT_PASSWORD)), [200, 'ok']);
});

test('no admin route answers without a session, whatever else is sent', async (context) => {
  const base = await openSetUp(context);
  base.browser.cookie = '';
  const secret = await base.localKey();
  const before = await base.store.count('events', {});
  for (const [method, pattern] of ADMIN_ROUTES) {
    const route = `${method} ${pattern}`;
    const path = pattern.replace(/:\w+/g, 'x');
    const body = method === 'GET' ? undefined : {};
    if (!OPEN_ROUTES.includes(route)) assert.deepEqual(outcome(await base.admin(method, path, body)), [401, 'sign_in_needed'], route);
    // An AI key opens nothing here, not even together with the sign-in routes.
    assert.deepEqual(outcome(await base.admin(method, path, body, { authorization: `Bearer ${secret}` })), [403, 'admin_only'], route);
    if (!OPEN_ROUTES.includes(route)) assert.equal((await base.admin(method, path, body, { cookie: `__Host-aeon_admin=${secret}` })).status, 401, route);
  }
  assert.deepEqual(OPEN_ROUTES, ['GET /api/admin/session', 'POST /api/admin/setup', 'POST /api/admin/login']);
  assert.deepEqual(outcome(await base.admin('GET', '/api/nothing')), [401, 'sign_in_needed']);
  assert.equal(await base.store.count('events', {}), before);
});

test('writes still need the page itself, signed in or not', async (context) => {
  const base = await openSetUp(context);
  const tries = [{ origin: 'https://evil.test' }, { 'x-aeon': '' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }];
  for (const headers of tries) {
    for (const path of ['/api/aeon/pause', '/api/admin/logout', '/api/admin/login']) assert.deepEqual(outcome(await base.admin('POST', path, {}, headers)), [403, 'bad_origin'], path);
  }
  assert.deepEqual(outcome(await base.admin('POST', '/api/admin/login', { password: 'x'.repeat(5000) })), [413, 'too_large']);
});

test('AIs and the kit work without a session', async (context) => {
  const base = openPublicBase(context);
  const authorization = `Bearer ${await base.localKey()}`;
  assert.equal((await base.send('GET', '/agent/v1/status', { headers: { authorization } })).status, 200);
  assert.equal((await base.send('GET', '/kit/aeon.py')).text, 'kit aeon.py');
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  assert.equal((await base.send('POST', '/mcp', { body: ping, headers: { authorization } })).status, 200);
  // The mode reaches /mcp: AI services that call from their own servers may send their own Origin.
  assert.equal((await base.send('POST', '/mcp', { body: ping, headers: { authorization, origin: 'https://ai.example' } })).status, 200);
  const local = openBase(context);
  const refused = await local.handle(new Request('http://127.0.0.1:8800/mcp', { method: 'POST', headers: { origin: 'https://ai.example' }, body: '{}' }));
  assert.equal(refused.status, 403);
});

test('five wrong guesses close the door for that caller for 15 minutes, on every instance', async (context) => {
  const base = await openSetUp(context);
  for (let count = 0; count < 5; count += 1) assert.equal((await base.signIn('wrong')).status, 403);
  const blocked = await base.signIn();
  assert.deepEqual([outcome(blocked), /15 分鐘/.test(blocked.body.error.message)], [[429, 'too_many_tries'], true]);
  const again = createHandler(publicOptions(base.ctx));
  const elsewhere = await again(new Request(`${PUBLIC_ORIGIN}/api/admin/login`, { method: 'POST', headers: { origin: PUBLIC_ORIGIN, 'x-aeon': '1' }, body: JSON.stringify({ password: PASSWORD }) }));
  assert.equal(elsewhere.status, 429);
  assert.equal(await isIn(base), true);
  assert.equal((await base.signIn(PASSWORD, '198.51.100.1')).status, 200);
  base.clock.minutes(15);
  assert.equal((await base.signIn()).status, 200);
  assert.deepEqual((await logOf(base)).filter(([kind]) => kind === 'admin_tries_blocked'), [['admin_tries_blocked', { address: '203.0', everyone: false }]]);
});

test('guesses sent at the same moment share one limit', async (context) => {
  const base = await openSetUp(context);
  const answers = await Promise.all(Array.from({ length: 12 }, () => base.signIn('wrong')));
  assert.equal(answers.filter(({ status }) => status === 403).length, 5);
  assert.equal(answers.filter(({ status }) => status === 429).length, 7);
});

test('three hundred wrong guesses from anywhere close the door for everyone, and signing in does not reset that', async (context) => {
  const base = await openSetUp(context);
  const key = 'admin_tries';
  const { value: none } = await base.store.get('settings', { key });
  const earlier = Array.from({ length: 299 }, (_, index) => ({ id: `try_${index}`, caller: `198.51.100.${index}`, at: base.clock.now }));
  await base.store.commit([{ op: 'update', table: 'settings', where: { key, value: none }, patch: { value: earlier }, expect: 1 }]);
  assert.equal((await base.signIn(PASSWORD, '192.0.2.1')).status, 200);
  assert.equal((await base.signIn('wrong', '192.0.2.1')).status, 403);
  assert.equal((await base.signIn(PASSWORD, '192.0.2.2')).status, 429);
  assert.deepEqual((await logOf(base)).at(-1), ['admin_tries_blocked', { address: '192.0', everyone: true }]);
  assert.equal((await base.store.get('settings', { key })).value.length, 300);
});

test('one IPv6 network gets twenty wrong guesses, however many addresses it uses', async (context) => {
  const base = openPublicBase(context);
  const guess = async (address, code = 'wrong') => (await base.admin('POST', '/api/admin/setup', { code, password: PASSWORD }, { 'x-test-address': address })).status;
  for (let count = 0; count < 20; count += 1) assert.equal(await guess(`2001:db8:1:${count.toString(16)}::1`), 403);
  assert.equal(await guess('2001:db8:1:ffff::1', SECRETS.setupCode), 429);
  assert.deepEqual(await logOf(base), [['admin_tries_blocked', { address: '2001:db8', everyone: false }]]);
  for (let count = 0; count < 5; count += 1) assert.equal(await guess('2001:db8:2:1::1'), 403);
  assert.equal(await guess('2001:db8:2:1::2'), 429);
  assert.equal(await guess('2001:db8:2:2::1', SECRETS.setupCode), 200);
});

test('a few strangers guessing wrong do not keep the admin out', async (context) => {
  const base = openPublicBase(context);
  for (let count = 0; count < 40; count += 1) await base.admin('POST', '/api/admin/setup', { code: 'wrong', password: PASSWORD }, { 'x-test-address': `198.51.100.${count % 8}` });
  assert.equal((await base.setUp()).status, 200);
});

test('wrong setup codes and wrong current passwords use the same limit', async (context) => {
  const base = openPublicBase(context);
  for (let count = 0; count < 5; count += 1) assert.equal((await base.setUp({ code: 'wrong' })).status, 403);
  assert.equal((await base.setUp()).status, 429);
  base.clock.minutes(15);
  assert.equal((await base.setUp()).status, 200);
  const change = () => base.admin('POST', '/api/admin/password', { current: 'wrong', next: NEXT_PASSWORD });
  for (let count = 0; count < 5; count += 1) assert.equal((await change()).status, 403);
  assert.equal((await change()).status, 429);
});

test('an IPv6 caller is the whole /64 around the address', () => {
  assert.equal(callerOf('2001:db8:1:2:3:4:5:6'), callerOf('2001:db8:1:2::9'));
  assert.notEqual(callerOf('2001:db8:1:2::9'), callerOf('2001:db8:1:3::9'));
  assert.deepEqual([callerOf('::ffff:203.0.113.7'), callerOf('203.0.113.7'), callerOf('::1'), callerOf(null)], ['203.0.113.7', '203.0.113.7', '0:0:0:0::/64', 'unknown']);
});

test('requests without a valid key are slowed per caller, and valid keys are not', async (context) => {
  const base = openPublicBase(context);
  const authorization = `Bearer ${await base.localKey()}`;
  const from = (address, path, headers = {}) => base.send('POST', path, { body: { jsonrpc: '2.0', id: 1, method: 'ping' }, headers: { 'x-test-address': address, ...headers } });
  for (let count = 0; count < 30; count += 1) {
    const headers = count % 2 ? {} : { authorization: 'Bearer aeon_wrong' };
    assert.equal((await from('192.0.2.1', count % 3 ? '/agent/v1/next' : '/mcp', headers)).status, 401);
  }
  const slowed = await from('192.0.2.1', '/agent/v1/next');
  assert.deepEqual([outcome(slowed), slowed.headers.get('retry-after')], [[429, 'rate_limited'], '60']);
  assert.equal((await from('192.0.2.1', '/mcp', { authorization: 'Bearer aeon_wrong' })).status, 429);
  assert.equal((await from('192.0.2.1', '/mcp', { authorization })).status, 200);
  assert.equal((await from('192.0.2.2', '/agent/v1/next')).status, 401);
  base.clock.minutes(1);
  assert.equal((await from('192.0.2.1', '/agent/v1/next')).status, 401);
});

test('every request without a working key counts, whatever its answer', async (context) => {
  const calls = [
    ['POST', '/agent/v1/next', '{oops', 400], ['POST', '/mcp', '{oops', 400], ['POST', '/agent/v1/nothing', '{}', 404],
    ['GET', '/agent/v1/next', undefined, 405], ['GET', '/agent/v1/guide', undefined, 200], ['POST', '/agent/v1/next', ' '.repeat(1_100_000), 413],
  ];
  for (const [method, path, body, expected] of calls) {
    const base = openPublicBase(context);
    const call = async (authorization) => (await base.handle(new Request(PUBLIC_ORIGIN + path, { method, headers: { authorization }, body }))).status;
    for (let count = 0; count < 30; count += 1) assert.equal(await call('Bearer aeon_garbage'), expected, path);
    assert.equal(await call('Bearer aeon_garbage'), 429, path);
    assert.equal(await call('Basic x'), 429, path);
    assert.equal(await call(`Bearer ${await base.localKey()}`), expected, path);
  }
});

test('a request that is turned away has not happened: a one-time code is still good a minute later', async (context) => {
  const base = await openSetUp(context);
  const { body: { code } } = await base.admin('POST', '/api/keys', { label: '家裡的 AI', scope: { type: 'all' } });
  const connect = () => base.send('POST', '/agent/v1/connect', { body: { code } });
  for (let count = 0; count < 30; count += 1) await base.send('POST', '/agent/v1/next', { body: {} });
  assert.equal((await connect()).status, 429);
  base.clock.minutes(1);
  const { status, body } = await connect();
  assert.deepEqual([status, body.label], [200, '家裡的 AI']);
});

test('a key that was taken back counts as no key', async (context) => {
  const base = openPublicBase(context);
  const authorization = `Bearer ${await base.localKey()}`;
  const call = async () => (await base.send('GET', '/agent/v1/guide', { headers: { authorization } })).status;
  for (let count = 0; count < 31; count += 1) assert.equal(await call(), 200);
  const [{ id }] = await base.store.list('keys');
  await revokeKey(base.ctx, id);
  for (let count = 0; count < 30; count += 1) assert.equal(await call(), 200);
  assert.equal(await call(), 429);
});

test('a limiter supplied by the deployment takes the place of the stored counter', async (context) => {
  const asked = [];
  const limiter = { check: async (caller) => asked.push(caller) < 2 };
  const base = openPublicBase(context, { limiter });
  const call = () => base.send('POST', '/agent/v1/next', { body: {} });
  assert.deepEqual([(await call()).status, (await call()).status], [401, 429]);
  assert.deepEqual(asked, ['203.0.113.7', '203.0.113.7']);
  assert.equal(await base.store.get('settings', { key: 'admin_strangers' }), null);
});

test('only the public host is served, and unknown paths are a plain 404', async (context) => {
  const base = await openSetUp(context);
  for (const origin of ['https://evil.test', `https://${HOST}:8443`, `https://x.${HOST}`]) {
    for (const path of ['/', '/api/admin/session', '/agent/v1/guide', '/mcp']) assert.equal((await base.handle(new Request(origin + path))).status, 403, origin + path);
  }
  const unknown = ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/.well-known/x.json', '/sign-in', '/api', '/mcp/', '/js/', '/a/.env'];
  for (const path of unknown) {
    const answer = await base.send('GET', path);
    assert.deepEqual([answer.status, answer.headers.get('content-type')], [404, 'text/plain; charset=utf-8'], path);
  }
  assert.equal((await base.send('POST', '/index.html', { body: {} })).status, 404);
  for (const path of ['/', '/index.html', '/js/pages/task-queue.mjs']) assert.equal(await base.handle(new Request(PUBLIC_ORIGIN + path)), null, path);
});

test('plain http is not served: pages move to https, programs are told and not redirected', async (context) => {
  const base = await openSetUp(context);
  const plainly = async (path, init) => base.handle(new Request(`http://${HOST}${path}`, init));
  for (const path of ['/', '/index.html?tab=1']) {
    const page = await plainly(path);
    assert.deepEqual([page.status, page.headers.get('location')], [308, PUBLIC_ORIGIN + path]);
  }
  const headers = { cookie: base.browser.cookie, origin: `http://${HOST}`, 'x-aeon': '1' };
  for (const path of ['/api/overview', '/api/admin/session', '/agent/v1/guide', '/mcp', '/kit/aeon.py']) {
    const refused = await plainly(path, { headers });
    assert.deepEqual([refused.status, refused.headers.get('location'), (await refused.json()).error.code], [403, null, 'https_needed'], path);
  }
  assert.equal((await plainly('/api/admin/login', { method: 'POST', headers, body: JSON.stringify({ password: PASSWORD }) })).status, 403);
  assert.equal((await plainly('/.well-known/oauth-protected-resource')).status, 404);
  assert.equal((await base.handle(new Request('http://evil.test/'))).status, 403);
  const loopback = createHandler({ ...publicOptions(base.ctx), publicHost: 'localhost:8800' });
  assert.equal((await loopback(new Request('http://localhost:8800/api/admin/session'))).status, 200);
  const lookalike = createHandler({ ...publicOptions(base.ctx), publicHost: 'localhost.example.com' });
  assert.equal((await lookalike(new Request('http://localhost.example.com/api/admin/session'))).status, 403);
});

test('every public answer carries the protective headers', async (context) => {
  const base = await openSetUp(context);
  for (const path of ['/api/overview', '/api/nothing', '/agent/v1/status', '/agent/v1/guide', '/mcp', '/kit/aeon.py', '/nowhere']) {
    const { headers } = await base.admin('GET', path);
    assert.equal(headers.get('x-robots-tag'), 'noindex, nofollow', path);
    assert.equal(headers.get('referrer-policy'), 'no-referrer');
    assert.equal(headers.get('x-content-type-options'), 'nosniff');
    assert.equal(headers.get('strict-transport-security'), 'max-age=31536000');
    assert.match(headers.get('content-security-policy'), /default-src 'self'.*frame-ancestors 'none'/);
    if (!['/kit/aeon.py', '/nowhere'].includes(path)) assert.equal(headers.get('cache-control'), 'no-store', path);
  }
});

test('the activity log tells who came and went, without secrets', async (context) => {
  const base = await openSetUp(context);
  await base.signIn(PASSWORD, '2001:db8:1:2::9');
  await base.admin('POST', '/api/admin/password', { current: PASSWORD, next: NEXT_PASSWORD });
  await base.admin('POST', '/api/admin/logout');
  assert.deepEqual(await logOf(base), [
    ['admin_set_up', { address: '203.0' }], ['admin_signed_in', { address: '2001:db8' }],
    ['admin_password_changed', { address: '203.0' }], ['admin_signed_out', { address: '203.0' }],
  ]);
});

test('no refusal repeats what was sent, nothing is printed, and people read plain words', async (context) => {
  const printed = context.mock.method(console, 'error', () => {});
  const base = openPublicBase(context);
  const canary = 'canary-canary-canary';
  const answers = [await base.setUp({ code: canary }), await base.setUp({ password: 'canary' }), await base.signIn(canary)];
  await base.setUp();
  answers.push(await base.signIn(canary), await base.setUp({ code: canary, password: canary }));
  answers.push(await base.admin('POST', '/api/admin/password', { current: canary, next: canary }), await base.admin('GET', '/api/overview', undefined, { cookie: `__Host-aeon_admin=${canary}` }));
  const broken = await base.handle(new Request(`${PUBLIC_ORIGIN}/api/admin/login`, { method: 'POST', headers: { origin: PUBLIC_ORIGIN, 'x-aeon': '1' }, body: `{"password":"${canary}"` }));
  answers.push({ status: broken.status, text: await broken.text(), body: null });
  for (const { status, text } of answers) {
    assert.ok(status >= 400);
    assert.doesNotMatch(text, /canary|example|cookie|session|hash|token/i);
  }
  assert.equal(printed.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify(await base.store.list('events')), /canary|example/);
});

test('a backup neither carries the password out nor replaces it', async (context) => {
  const base = await openSetUp(context);
  const { body: backup } = await base.admin('GET', '/api/aeon/export');
  assert.ok(!backup.tables.settings.some(({ key }) => key.startsWith('admin_')));
  const other = await openSetUp(context);
  await other.admin('POST', '/api/admin/password', { current: PASSWORD, next: NEXT_PASSWORD });
  assert.deepEqual(outcome(await other.admin('POST', '/api/aeon/import', { backup, replace: true })), [200, 'ok']);
  assert.equal(await isIn(other), true);
  assert.deepEqual(outcome(await other.signIn()), [403, 'wrong_password']);

  // A crafted backup that brings its own password changes nothing either.
  const tables = { ...backup.tables, settings: [await base.store.get('settings', { key: 'admin_account' })] };
  const crafted = await reprint({ ...backup, tables });
  assert.deepEqual(outcome(await other.admin('POST', '/api/aeon/import', { backup: crafted, replace: true })), [200, 'ok']);
  assert.deepEqual(outcome(await other.signIn()), [403, 'wrong_password']);
  assert.deepEqual(outcome(await other.admin('POST', '/api/aeon/import', { backup: { ...crafted, fingerprint: 'x' }, replace: true })), [422, 'invalid_backup']);
});

test('a sign-out or a password change during an import is not undone', async (context) => {
  const base = await openSetUp(context);
  const { body: backup } = await base.admin('GET', '/api/aeon/export');
  // Lets the rival finish at the last moment before everything changes places.
  const interrupt = (rival) => {
    const { commit } = base.store;
    base.store.commit = async (operations) => {
      if (operations.some(({ op }) => op === 'exchange')) {
        base.store.commit = commit;
        await rival();
      }
      return commit(operations);
    };
  };
  const importNow = () => base.admin('POST', '/api/aeon/import', { backup, replace: true });
  const { cookie } = base.browser;
  const auth = { ctx: base.ctx, secrets: SECRETS };
  interrupt(() => signOutEverywhere(auth, '203.0.113.7'));
  assert.deepEqual(outcome(await importNow()), [409, 'data_moved_on']);
  assert.equal(await isIn(base, cookie), false);

  await base.signIn();
  interrupt(() => changePassword(auth, { current: PASSWORD, next: NEXT_PASSWORD }, '203.0.113.7'));
  assert.deepEqual(outcome(await importNow()), [409, 'data_moved_on']);
  assert.deepEqual(outcome(await base.signIn()), [403, 'wrong_password']);
  assert.deepEqual(outcome(await base.signIn(NEXT_PASSWORD)), [200, 'ok']);
});

test('on the admin\'s own computer nobody signs in', async (context) => {
  const base = openBase(context);
  assert.deepEqual(await base.must('GET', '/api/admin/session'), { mode: 'local', setup_needed: false, signed_in: true });
  for (const name of ['setup', 'login', 'logout', 'password']) assert.equal((await base.admin('POST', `/api/admin/${name}`, {})).body.error.code, 'unknown_route');
  const response = await base.handle(new Request('http://127.0.0.1:8800/api/overview'));
  assert.deepEqual([...response.headers.keys()], ['cache-control', 'content-type', 'etag']);
  assert.equal(await base.handle(new Request('http://127.0.0.1:8800/.well-known/oauth-protected-resource')), null);
});
