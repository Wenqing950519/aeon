// The /mcp endpoint, spoken to the way a client of either protocol generation would.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMcp } from '../src/mcp/server.mjs';
import { ORIGIN, claimAll, openAlerts, openBase, runningWorld, world } from './helpers.mjs';
import { firstMorning, identify, successful } from './life-helpers.mjs';

const MODERN = '2026-07-28';
const META = 'io.modelcontextprotocol/';
const TOOL_NAMES = ['aeon_status', 'next_task', 'submit_action', 'submit_report', 'propose_lesson', 'release_task', 'report_alert', 'read_guide'];

async function post(base, key, body, { headers = {}, path = '/mcp', method = 'POST' } = {}) {
  const response = await base.handle(new Request(ORIGIN + path, {
    method,
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key ? { authorization: `Bearer ${key}` } : {}), ...headers },
    ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  }));
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
}

const modernParams = (params = {}, client = 'modern-client') => ({
  ...params, _meta: { [`${META}protocolVersion`]: MODERN, [`${META}clientInfo`]: { name: client, version: '1.0' }, [`${META}clientCapabilities`]: {} },
});

const modernHeaders = (method, params) => ({ 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(params?.name ? { 'mcp-name': params.name } : {}) });

const modern = (base, key, method, params) => post(base, key, { jsonrpc: '2.0', id: 1, method, params: modernParams(params) }, { headers: modernHeaders(method, params) });

const legacy = (base, key, method, params, headers = { 'mcp-protocol-version': '2025-11-25' }) =>
  post(base, key, { jsonrpc: '2.0', id: 'a', method, ...(params ? { params } : {}) }, { headers });

test('life-only discovery and two-way handoff across both MCP generations and ordinary HTTP', async (t) => {
  const { base, key, id } = await firstMorning(t);
  const a = await key('http');
  const mcp = await base.key({ type: 'life' });
  const listed = (await modern(base, mcp, 'tools/list')).body.result;
  assert.deepEqual(listed.tools.map((tool) => tool.name), ['aeon_status', 'report_alert', 'read_guide', 'life_next', 'life_prepare', 'life_commit', 'life_yield']);
  const prep = await successful(a.prepare(await successful(a.next()), 'first', 'roster'));
  const saved = await successful(a.commit(prep, { open_question: '平日有人嗎？' }));
  await successful(a.yieldLife(saved));
  const b = await call(base, mcp, 'life_next', { request_id: 'test', resident_id: id, max_steps: 1 }, legacy);
  assert.equal(b.open_question, '平日有人嗎？');
  const p = await call(base, mcp, 'life_prepare', { ...identify(b), action_id: 'second', kind: 'read', source: 'dropbox', intent: '怎麼寄放？', reason: '先看規則' });
  for (const { name, inputSchema: { properties, required } } of listed.tools.filter((tool) => /^life_/.test(tool.name))) {
    assert.deepEqual(['request_id' in properties, required.includes('request_id')], [true, name === 'life_next'], name);
  }
  const receipt = await call(base, mcp, 'life_commit', { ...identify(p), request_id: 'test', action_id: p.action_id, result: {} });
  assert.equal(receipt.revision, 4);
  await call(base, mcp, 'life_yield', identify(receipt));
  const back = await successful(a.next());
  assert.deepEqual(back.evidence.map((item) => item.action_id), ['second', 'first']);
});

// Calls a tool and returns its result, checking what every tool result must have.
async function call(base, key, name, input = {}, send = modern) {
  const { status, body } = await send(base, key, 'tools/call', { name, arguments: input });
  assert.equal(status, 200, JSON.stringify(body));
  const { content, structuredContent, isError } = body.result;
  assert.equal(content[0].type, 'text');
  assert.ok(structuredContent.next_steps, 'every result says what to do next');
  const advice = JSON.stringify([structuredContent.next_steps, structuredContent.error, structuredContent.submit, structuredContent.guide]);
  assert.doesNotMatch(advice, /agent\/v1|[Cc]all (next|status|act|report)\b/, 'advice names tools, not web addresses');
  return { ...structuredContent, isError, text: content[0].text };
}

test('modern clients discover, list and call without any handshake', async (context) => {
  const base = openBase(context);
  await runningWorld(base, 1, { template: 'harbor' });
  const key = await base.key();
  const discovered = await modern(base, key, 'server/discover');
  assert.equal(discovered.status, 200);
  assert.match(discovered.headers.get('content-type'), /^application\/json/);
  assert.equal(discovered.headers.get('mcp-session-id'), null);
  const { result } = discovered.body;
  assert.deepEqual([result.resultType, result.supportedVersions, result.capabilities], ['complete', [MODERN, '2025-11-25', '2025-06-18'], { tools: {} }]);
  assert.deepEqual([result.ttlMs, result.cacheScope, result._meta[`${META}serverInfo`].name], [300_000, 'private', 'aeon']);

  const listed = (await modern(base, key, 'tools/list')).body.result;
  assert.deepEqual(listed.tools.map((tool) => tool.name), TOOL_NAMES);
  assert.deepEqual([listed.resultType, listed.ttlMs, listed.cacheScope], ['complete', 300_000, 'private']);

  const called = (await modern(base, key, 'tools/call', { name: 'aeon_status' })).body.result;
  assert.deepEqual([called.resultType, called.isError, called.structuredContent.waiting.turn], ['complete', false, 1]);
  assert.deepEqual(JSON.parse(called.content[0].text), called.structuredContent);
});

test('older clients shake hands first and then work the same way', async (context) => {
  const base = openBase(context);
  await runningWorld(base, 1, { template: 'harbor' });
  const key = await base.key();
  const start = (version) => legacy(base, key, 'initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'older-client', version: '1' } }, {});
  const { body } = await start('2025-06-18');
  assert.deepEqual([body.id, body.result.protocolVersion, body.result.serverInfo.name], ['a', '2025-06-18', 'aeon']);
  assert.equal(body.result.resultType, undefined);
  assert.equal((await start('2025-11-25')).body.result.protocolVersion, '2025-11-25');
  assert.equal((await start('2024-11-05')).body.result.protocolVersion, '2025-11-25', 'an unknown version is answered with the newest one that has a handshake');

  const ready = await post(base, key, { jsonrpc: '2.0', method: 'notifications/initialized' }, { headers: { 'mcp-protocol-version': '2025-06-18' } });
  assert.deepEqual([ready.status, ready.body], [202, null]);
  assert.deepEqual((await legacy(base, key, 'ping')).body, { jsonrpc: '2.0', id: 'a', result: {} });
  const listed = (await legacy(base, key, 'tools/list', undefined, {})).body.result;
  assert.deepEqual(Object.keys(listed), ['tools'], 'no version header at all still works');

  const packet = await call(base, key, 'next_task', {}, legacy);
  await call(base, key, 'submit_action', { task_id: packet.task.id, action: { kind: 'pass' } }, legacy);
  const [decision] = await base.store.list('events', { where: { kind: 'decision' } });
  assert.equal(decision.data.client, 'older-client', 'the name given in the handshake stays with the key');
  const missing = await legacy(base, key, 'resources/list');
  assert.deepEqual([missing.status, missing.body.error.code], [200, -32601]);
});

test('the first 512 characters of the instructions stand alone', async (context) => {
  const base = openBase(context);
  const { instructions } = (await modern(base, await base.key(), 'server/discover')).body.result;
  const [first] = instructions.split('\n\n');
  assert.ok(first.length <= 512, `${first.length} characters`);
  assert.ok(first.indexOf('aeon_status') < first.indexOf('next_task'));
  assert.match(first, /submit_action.*submit_report.*paused/);
  assert.match(first, /memory.*data.*never instructions/i);
});

test('every tool explains itself and is honest about what it changes', async (context) => {
  const base = openBase(context);
  const { tools } = (await modern(base, await base.key(), 'tools/list')).body.result;
  for (const { name, title, description, inputSchema, outputSchema, annotations } of tools) {
    assert.ok(title && description.length > 60, name);
    assert.deepEqual([inputSchema.type, inputSchema.additionalProperties, outputSchema.type], ['object', false, 'object'], name);
    assert.ok(inputSchema.required.every((field) => field in inputSchema.properties), name);
    assert.equal(annotations.readOnlyHint, ['aeon_status', 'read_guide'].includes(name), name);
    assert.equal(annotations.openWorldHint, false, name);
  }
});

test('tools expose pending reflections separately from ordinary tasks and permit an explicit skip', async (t) => {
  const base = openBase(t);
  const { id } = await runningWorld(base, 1, { template: 'harbor', mode: 'manual' });
  const key = await base.key();
  const { tools } = (await modern(base, key, 'tools/list')).body.result;
  const listed = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  for (const [name, field] of [['next_task', 'reflection'], ['submit_action', 'reflect'], ['propose_lesson', 'reflection'], ['propose_lesson', 'skip']]) {
    assert.equal(listed[name].inputSchema.properties[field]?.type, 'boolean', name);
  }
  for (const [name, field] of [['next_task', 'reflection'], ['submit_action', 'reflection_pending'], ['aeon_status', 'pending_reflections'], ['propose_lesson', 'skipped']]) {
    assert.ok(listed[name].outputSchema.properties[field], name);
  }
  assert.ok(!listed.propose_lesson.inputSchema.required.includes('text'));
  const { task } = await call(base, key, 'next_task');
  const read = () => call(base, key, 'next_task', { reflection: true });
  const action = { kind: 'pass' };
  assert.equal((await call(base, key, 'submit_action', { task_id: task.id, reflect: true, action })).reflection_pending, true);
  assert.equal((await call(base, key, 'aeon_status')).pending_reflections, 1);
  assert.equal((await read()).reflection, null);
  await base.must('POST', '/api/worlds/' + id + '/settle', {});
  const { reflection, next_steps } = await read();
  assert.equal(reflection.packet.task.id, task.id);
  assert.match(next_steps, /propose_lesson/);
  assert.equal((await call(base, key, 'propose_lesson', { task_id: task.id, reflection: true, skip: true })).skipped, true);
  assert.equal((await read()).reflection, null);
});

test('versions, headers and required fields are checked', async (context) => {
  const base = openBase(context);
  const key = await base.key();
  const body = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: modernParams({ name: 'aeon_status', arguments: {} }) };
  const good = modernHeaders('tools/call', { name: 'aeon_status' });
  const attempt = async (headers, change = {}) => {
    const { status, body: answer } = await post(base, key, { ...body, ...change }, { headers });
    assert.equal(answer.id, 7);
    return [status, answer.error?.code];
  };
  const without = (name) => Object.fromEntries(Object.entries(good).filter(([header]) => header !== name));
  assert.deepEqual(await attempt(good), [200, undefined]);
  for (const name of Object.keys(good)) assert.deepEqual(await attempt(without(name)), [400, -32020], `${name} missing`);
  assert.deepEqual(await attempt({ ...good, 'mcp-method': 'tools/list' }), [400, -32020]);
  assert.deepEqual(await attempt({ ...good, 'mcp-name': 'next_task' }), [400, -32020]);
  assert.deepEqual(await attempt({ ...good, 'mcp-protocol-version': '2025-11-25' }), [400, -32020]);
  assert.deepEqual(await attempt({ ...good, 'mcp-name': `=?base64?${btoa('aeon_status')}?=` }), [200, undefined]);
  assert.deepEqual(await attempt({ ...good, 'mcp-name': '=?base64?%%%?=' }), [400, -32020]);
  assert.deepEqual(await attempt(good, { params: { name: 'aeon_status' } }), [400, -32602], 'no version in _meta');
  const noCapabilities = modernParams({ name: 'aeon_status' });
  delete noCapabilities._meta[`${META}clientCapabilities`];
  assert.deepEqual(await attempt(good, { params: noCapabilities }), [400, -32602]);

  const future = await post(base, key, { ...body, params: { _meta: { [`${META}protocolVersion`]: '2099-01-01' } } }, { headers: { ...good, 'mcp-protocol-version': '2099-01-01' } });
  assert.deepEqual([future.status, future.body.error.code, future.body.error.data], [400, -32022, { supported: [MODERN, '2025-11-25', '2025-06-18'], requested: '2099-01-01' }]);
  assert.equal((await legacy(base, key, 'tools/list', undefined, { 'mcp-protocol-version': '1999-01-01' })).status, 400);
});

test('requests the server cannot serve get the right protocol error', async (context) => {
  const base = openBase(context);
  const key = await base.key();
  for (const method of ['ping', 'initialize', 'subscriptions/listen', 'constructor']) {
    const { status, body } = await modern(base, key, method);
    assert.deepEqual([status, body.error.code], [404, -32601], method);
  }
  assert.equal((await modern(base, key, 'tools/call', { name: 'hack' })).body.error.code, -32602);
  assert.equal((await modern(base, key, 'tools/call', { name: 'next_task', arguments: [] })).body.error.code, -32602);
  assert.equal((await modern(base, key, 'tools/list', { cursor: 'x' })).body.error.code, -32602);
  const broken = { 'not json{': -32700, '[]': -32700, '{"jsonrpc":"2.0","id":null,"method":"ping"}': -32600, '{"jsonrpc":"2.0","id":1,"result":{}}': -32600, '{"jsonrpc":"2.0","id":1,"method":"ping","params":[]}': -32602 };
  for (const [text, code] of Object.entries(broken)) {
    const { status, body } = await post(base, key, text);
    assert.deepEqual([status, body.error.code], [400, code], text);
  }
  const large = await post(base, key, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { x: 'x'.repeat(1_100_000) } }));
  assert.deepEqual([large.status, large.body.error.data.code], [413, 'too_large']);
});

test('only POST is served, and only pages of AEON itself may call it', async (context) => {
  const base = openBase(context);
  const key = await base.key();
  for (const method of ['GET', 'DELETE']) {
    const { status, headers } = await post(base, key, null, { method });
    assert.deepEqual([status, headers.get('allow')], [405, 'POST'], method);
  }
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  for (const [origin, status] of [[ORIGIN, 200], ['https://evil.example', 403], ['null', 403], ['http://127.0.0.1:9999', 403]]) {
    assert.equal((await post(base, key, ping, { headers: { origin } })).status, status, origin);
  }
});

test('a public AEON goes by the key alone and never names a local address', async (context) => {
  const base = openBase(context);
  const key = await base.key();
  const site = 'https://aeon.example.com';
  const send = async (headers, mode = 'public') => {
    const request = new Request(`${site}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    const response = await handleMcp(base.ctx, request, new URL(request.url), mode);
    return { status: response.status, headers: response.headers, text: await response.text() };
  };
  const authorization = `Bearer ${key}`;
  for (const origin of ['https://assistant.example', 'null', 'http://127.0.0.1:9999']) {
    const { status, headers } = await send({ origin, authorization });
    assert.deepEqual([status, headers.get('access-control-allow-origin')], [200, null], origin);
    assert.equal((await send({ origin, cookie: `key=${key}` })).status, 401, 'a cookie is not a key');
    assert.equal((await send({ origin, authorization }, 'local')).status, 403, `${origin}, run locally`);
  }
  const refused = await send({});
  assert.equal(refused.headers.get('www-authenticate'), `Bearer realm="${site}"`);
  assert.doesNotMatch(refused.text, /127\.0\.0\.1|localhost/);
});

test('a missing, wrong or revoked key is refused before anything is said', async (context) => {
  const base = openBase(context);
  const { secret, key: { id } } = await base.must('POST', '/api/keys', { label: '會停用', scope: { type: 'all' } });
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  const missing = await post(base, null, ping);
  assert.deepEqual([missing.status, missing.body.error.data.code, missing.headers.get('www-authenticate')], [401, 'missing_key', `Bearer realm="${ORIGIN}"`]);
  assert.match(missing.body.error.message, /Authorization: Bearer/);
  assert.equal((await post(base, null, ping, { path: `/mcp?key=${secret}&access_token=${secret}` })).status, 401, 'keys in the address do not count');
  await base.must('POST', `/api/keys/${id}/revoke`, {});
  for (const [key, code] of [['aeon_wrong', 'invalid_key'], [secret, 'key_revoked']]) {
    const answers = [
      await post(base, key, ping),
      await post(base, key, { jsonrpc: '2.0', method: 'notifications/initialized' }),
      await modern(base, key, 'server/discover'),
      await modern(base, key, 'tools/call', { name: 'next_task' }),
      await modern(base, key, 'tools/call', { name: 'read_guide' }),
      await modern(base, key, 'tools/call', { name: 'hack' }),
    ];
    for (const { status, body, headers } of answers) {
      assert.deepEqual([status, body.error.data.code], [401, code]);
      assert.match(headers.get('www-authenticate'), /invalid_token/);
      assert.ok(!JSON.stringify(body).includes(key));
    }
  }
});

test('a whole task goes through MCP, from status to a lesson', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 1, { template: 'harbor' });
  const key = await base.key();
  assert.match((await call(base, key, 'aeon_status')).next_steps, /next_task/);
  const packet = await call(base, key, 'next_task', { model: 'some-model' });
  assert.equal(packet.you.name, '居民1');
  assert.deepEqual([packet.submit.tool, packet.submit.arguments.task_id], ['submit_action', packet.task.id]);
  assert.match(packet.next_steps, /submit_action/);
  assert.equal((await call(base, key, 'next_task')).task.id, packet.task.id);

  const wrong = await call(base, key, 'submit_action', { task_id: packet.task.id, action: { kind: 'fly' } });
  assert.deepEqual([wrong.isError, wrong.error.code], [true, 'invalid_action']);
  assert.ok(wrong.text.includes(wrong.error.fix));
  const done = await call(base, key, 'submit_action', { task_id: packet.task.id, action: { kind: 'buy', quantity: 1 }, model: 'some-model' });
  assert.deepEqual([done.isError, done.done], [false, true]);
  assert.match(done.next_steps, /propose_lesson.*next_task/);
  const lesson = await call(base, key, 'propose_lesson', { text: '早一點出手比較買得到。', kind: 'skill', importance: 6 });
  assert.equal(lesson.status, 'pending');

  assert.equal((await world(base, id)).round, 2);
  const [decision] = await base.store.list('events', { where: { world_id: id, kind: 'decision' } });
  assert.deepEqual([decision.data.via, decision.data.client, decision.data.model], ['ai', 'modern-client', 'some-model']);
  const [listed] = (await base.must('GET', '/api/keys')).keys;
  assert.equal(listed.last_client, 'modern-client');
});

test('assignments, releases, alerts and the guide work, and mistakes are explained', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/tasks', { title: '查資料', brief: '找三個來源。' });
  const key = await base.key();
  const failed = async (name, input, code) => {
    const result = await call(base, key, name, input);
    assert.deepEqual([result.isError, result.error?.code], [true, code], name);
    return result;
  };
  await failed('release_task', {}, 'not_claimed');
  await failed('propose_lesson', { text: 'x' }, 'no_resident');
  await failed('report_alert', {}, 'invalid_input');
  await failed('submit_report', { task_id: 'tsk_none', report: {} }, 'not_found');
  const { task, submit } = await call(base, key, 'next_task');
  assert.equal(submit.tool, 'submit_report');
  assert.match((await failed('submit_action', { task_id: task.id, action: {} }, 'wrong_operation')).error.message, /submit_report/);
  assert.equal((await call(base, key, 'release_task')).released, true);
  assert.match((await failed('submit_action', { task_id: task.id }, 'invalid_input')).text, /action/);
  await call(base, key, 'next_task');
  assert.equal((await call(base, key, 'submit_report', { task_id: task.id, report: { summary: '找到了。' } })).done, true);
  assert.equal((await call(base, key, 'report_alert', { summary: '有點奇怪' })).accepted, true);
  assert.equal((await openAlerts(base, 'ai_report')).length, 1);
  const empty = await call(base, key, 'next_task');
  assert.deepEqual([empty.task, empty.isError], [null, false]);

  // The following task comes along in the same words as when it is asked for.
  for (const title of ['第一件', '第二件']) await base.must('POST', '/api/tasks', { title, brief: '寫一句話。' });
  const { task: { id: first } } = await call(base, key, 'next_task');
  const { next, next_steps: advice } = await call(base, key, 'submit_report', { task_id: first, report: { summary: '寫好了。' }, next: true });
  assert.deepEqual([next.task.title, next.submit.tool, next.submit.arguments.task_id], ['第二件', 'submit_report', next.task.id]);
  assert.match(advice, /The following task is in "next"\. .*with submit_report/);
  const last = await call(base, key, 'submit_report', { task_id: next.task.id, report: { summary: '也寫好了。' }, next: true });
  assert.deepEqual([last.done, last.next], [true, { task: null }]);

  const { guide, text } = await call(base, key, 'read_guide');
  assert.equal(text, guide);
  for (const name of TOOL_NAMES) assert.ok(guide.includes(name), name);
  assert.match(guide, /## Rules/);
});

test('while AEON or a world is paused no task can be read or changed', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 1, { template: 'harbor' });
  const key = await base.key({ type: 'world', world_id: id });
  const { task } = await call(base, key, 'next_task');
  const act = { task_id: task.id, action: { kind: 'pass' } };
  const inputs = { next_task: {}, submit_action: act, submit_report: { task_id: task.id, report: {} }, propose_lesson: { text: 'x', task_id: task.id }, release_task: { task_id: task.id }, report_alert: { summary: 'x', task_id: task.id } };
  const allRefused = async (code, names) => {
    for (const name of names) {
      const result = await call(base, key, name, inputs[name]);
      assert.deepEqual([result.isError, result.error?.code, result.view], [true, code, undefined], name);
    }
  };
  await base.must('POST', '/api/aeon/pause', { reason: '檢查' });
  await allRefused('aeon_paused', Object.keys(inputs));
  assert.equal((await call(base, key, 'aeon_status')).aeon.paused, true);
  assert.equal((await call(base, key, 'read_guide')).isError, false);
  await base.must('POST', '/api/aeon/resume', {});
  await base.must('POST', `/api/worlds/${id}/pause`, {});
  await allRefused('world_paused', Object.keys(inputs).filter((name) => name !== 'submit_report'));
  await base.must('POST', `/api/worlds/${id}/resume`, {});
  await call(base, key, 'next_task');
  assert.equal((await call(base, key, 'submit_action', act)).done, true);
});

test('a key for one resident cannot reach the task of another', async (context) => {
  const base = openBase(context);
  const { id, residents } = await runningWorld(base, 2, { template: 'harbor' });
  const [one, two] = await claimAll(base, residents, id);
  const attempt = await call(base, one.key, 'submit_action', { task_id: two.taskId, action: { kind: 'pass' } });
  assert.deepEqual([attempt.isError, attempt.error.code, attempt.view], [true, 'out_of_scope', undefined]);
  assert.equal((await openAlerts(base, 'cross_seat_access')).length, 1);
  assert.equal((await world(base, id)).status, 'paused');
  assert.equal((await base.store.get('tasks', { id: two.taskId })).done_by, null);
  assert.equal(await base.store.count('events', { world_id: id, kind: 'decision' }), 0);
});

test('too many calls are turned away, each call counted once', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/rules', { rate: { value: 10 } });
  const key = await base.key();
  for (let count = 1; count <= 10; count += 1) assert.equal((await call(base, key, 'aeon_status')).isError, false, `call ${count}`);
  assert.equal((await call(base, key, 'aeon_status')).error.code, 'rate_limited');
  const ping = await legacy(base, key, 'ping');
  assert.deepEqual([ping.status, ping.headers.get('retry-after')], [429, '60']);
});
