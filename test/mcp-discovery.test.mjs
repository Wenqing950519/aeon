// Exercise the advertised contract and the calls made through it, without a network or a real timer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connect } from '../src/core/keys.mjs';
import { createExploration } from '../src/core/exploration.mjs';
import { ORIGIN, addResidents, openBase } from './helpers.mjs';
import { identify } from './life-helpers.mjs';

function client(base, key) {
  async function send(method, params = {}) {
    const headers = { authorization: 'Bearer ' + key, 'content-type': 'application/json' };
    if (method === 'server/discover') {
      headers['mcp-method'] = method;
      headers['mcp-protocol-version'] = '2026-07-28';
      params._meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
    }
    const response = await base.handle(new Request(ORIGIN + '/mcp', {
      method: 'POST', headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }));
    assert.equal(response.status, 200);
    const { result } = await response.json();
    return result;
  }
  return {
    discover: () => send('server/discover'),
    initialize: () => send('initialize', { protocolVersion: '2025-11-25' }),
    list: async () => Object.fromEntries((await send('tools/list')).tools.map((tool) => [tool.name, tool])),
    call: async (name, args = {}) => {
      const { structuredContent: data, content } = await send('tools/call', { name, arguments: args });
      if (name === 'read_guide') assert.equal(content[0].text, data.guide);
      else if (!data.error) assert.deepEqual(JSON.parse(content[0].text), data);
      return data;
    },
  };
}

async function timed(base, options = {}) {
  const resident_ids = options.resident_ids ?? await addResidents(base.ctx, 1);
  const { code } = await createExploration(base.ctx, { resident_ids, grant: 4, minutes: 240, ...options });
  const { key } = await connect(base.ctx, { code });
  return client(base, key);
}

const capabilities = (tools) => tools.life_next.inputSchema.properties.capabilities.items.enum;
const variants = (tools) => tools.life_prepare.inputSchema.properties.tool.oneOf;
const names = (tools) => variants(tools).map(({ properties }) => properties.action.const).sort();

test('the life tool list separates exact web reads, offline discovery and timed public search', async (t) => {
  const base = openBase(t);
  const fixed = client(base, await base.key({ type: 'life_web' }));
  const original = await fixed.list();
  assert.deepEqual(capabilities(original), ['offline', 'web']);
  assert.equal(original.life_prepare.inputSchema.properties.tool, undefined);
  const offline = await timed(base, { web_limit: 2 });
  const local = await offline.list();
  const material = local.life_prepare.outputSchema.properties.material;
  assert.equal(material?.properties.page_ref.type, 'string');
  const lessonOf = (tools) => tools.life_commit.inputSchema.properties.result.properties.lesson.properties;
  assert.equal(lessonOf(local).page_ref.type, 'string');
  assert.equal(lessonOf(original).page_ref, undefined);
  assert.ok(!capabilities(local).includes('search'));
  assert.deepEqual(names(local), ['index', 'library', 'note']);
  assert.equal(local.life_prepare.annotations.openWorldHint, false);
  const limited = await offline.call('life_next', { request_id: 'local', capabilities: ['search'] });
  assert.ok(!limited.capabilities.includes('search'));
  assert.ok(!limited.discovery.tools.includes('open'));
  const online = await timed(base, { search: true, web_limit: 2 });
  const tools = await online.list();
  assert.ok(capabilities(tools).includes('search'));
  assert.deepEqual(names(tools), ['index', 'library', 'note', 'open', 'search']);
  assert.equal(tools.life_prepare.annotations.openWorldHint, true);
  const first = await online.call('life_next', { request_id: 'public', capabilities: ['search'] });
  assert.ok(first.capabilities.includes('search'));
  assert.deepEqual(first.web_sources, []);
  assert.ok(!first.capabilities.includes('web'));
  assert.deepEqual(await fixed.list(), original, 'no settings leaked into an older connection');
});

test('the timed schema gives one closed shape per discovery action and describes both return points', async (t) => {
  const base = openBase(t);
  const guest = await timed(base, { search: true, web_limit: 3, social: true, compute: true });
  const tools = await guest.list();
  const shapes = {
    index: 'query', library: 'book_id page?', note: 'title text', search: 'query language?',
    open: 'result_id', compute: 'title program data',
    invite: 'to text', reply: 'thread answer text commitment?', withdraw: 'thread text?', publish: 'text thread?',
    propose: 'text resource? commitment?', fulfill: 'thread text work?',
  };
  assert.ok(tools.life_prepare.inputSchema.properties.kind.enum.includes('discover'));
  assert.deepEqual(names(tools), Object.keys(shapes).sort());
  for (const schema of variants(tools)) {
    const { action, ...fields } = schema.properties;
    const expected = shapes[action.const].split(' ');
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(Object.keys(fields).sort(), expected.map((field) => field.replace('?', '')).sort());
    assert.deepEqual(schema.required.toSorted(), ['action', ...expected.filter((field) => !field.endsWith('?'))].sort());
    if (fields.data) assert.deepEqual([fields.data.type, fields.data.items.type], ['array', 'number']);
    if (fields.language) assert.deepEqual(fields.language.enum, ['zh', 'en']);
    if (fields.page) assert.deepEqual([fields.page.type, fields.page.minimum], ['integer', 1]);
    if (fields.answer) assert.deepEqual(fields.answer.enum, ['accept', 'decline']);
  }
  for (const name of ['life_next', 'life_prepare', 'life_commit']) {
    assert.ok(tools[name].outputSchema.properties.discovery, name);
  }
  const { properties } = tools.life_next.outputSchema.properties.discovery;
  assert.equal(properties.tools.items.type, 'string');
  for (const field of ['results', 'history', 'index', 'community', 'reading_hint']) assert.ok(properties[field], field);
  const library = properties.library.properties;
  assert.deepEqual(library.books.items.properties.kind.enum, ['reading', 'resource']);
  assert.deepEqual(library.bookmarks.items.properties.page.type, 'integer');
});

test('public web search advertises optional library resources and omits the Wikipedia language selector', async (t) => {
  const base = openBase(t);
  const guest = await timed(base, { search: true, search_scope: 'web', web_limit: 3 });
  const tools = await guest.list();
  const schema = variants(tools).find(({ properties }) => properties.action.const === 'search');
  assert.deepEqual(schema.required, ['action', 'query']);
  assert.equal(schema.properties.resource_id.type, 'string');
  assert.equal(schema.properties.language, undefined);
  assert.match((await guest.call('read_guide')).guide, /public web search/i);
});

test('guide and status leave the clock stopped, and the server calls out wrap-up and the deadline', async (t) => {
  const base = openBase(t);
  const guest = await timed(base);
  const { guide } = await guest.call('read_guide');
  assert.match(guide, /240 minutes/);
  assert.equal((await guest.initialize()).instructions, guide);
  const httpGuide = (await base.agent('', 'guide')).body.guide;
  for (const word of ['discovery.tools', 'discovery.library.bookmarks', 'discovery.reading_hint', 'result_id',
    'wrap_at', 'ends_at', 'remaining_seconds', 'life_yield', 'untrusted', 'review']) {
    assert.ok(guide.includes(word), word);
    assert.ok(httpGuide.includes(word), word);
  }
  const before = await guest.call('aeon_status');
  assert.equal(before.exploration.started_at, null);
  const started = await guest.call('life_next', { request_id: 'arrival' });
  assert.equal(started.exploration.status, 'active');
  base.clock.minutes(120);
  const reconnect = await guest.discover();
  assert.ok(reconnect.instructions.includes(started.exploration.ends_at));
  assert.ok(reconnect.instructions.includes(started.exploration.wrap_at));
  assert.match(reconnect.instructions, /7200 seconds/);
  assert.ok(!reconnect.ttlMs, 'do not cache a live countdown');
  assert.equal((await guest.call('read_guide')).guide, reconnect.instructions);
  base.clock.minutes(110);
  const wrap = await guest.call('life_next', { request_id: 'arrival' });
  assert.equal(wrap.status, 'wrapping');
  assert.equal(wrap.exploration.remaining_seconds, 600);
  assert.equal(wrap.exploration.ends_at, started.exploration.ends_at);
});

test('a resident can save a private note over MCP and see it once after a repeated commit', async (t) => {
  const base = openBase(t);
  const guest = await timed(base);
  const first = await guest.call('life_next', { request_id: 'morning', capabilities: ['offline'] });
  assert.ok(first.discovery.tools.includes('note'));
  const tool = { action: 'note', title: '紀錄', text: '想留給自己下次再看的問題' };
  const prepared = await guest.call('life_prepare', {
    ...identify(first), kind: 'discover', tool, action_id: 'save-note', intent: '留下一個想法', reason: '改天再想',
  });
  assert.equal(prepared.error, undefined);
  const args = { ...identify(prepared), action_id: 'save-note', result: { open_question: '這個想法值得繼續嗎？' } };
  const saved = await guest.call('life_commit', args);
  assert.equal(saved.accepted, true);
  const { history, index } = saved.next.discovery;
  assert.equal(history[0].work_id, saved.discovery.work_id);
  assert.equal(history[0].text, undefined);
  assert.equal(index.works[0].id, saved.discovery.work_id);
  assert.equal(index.works[0].text, tool.text);
  const again = await guest.call('life_commit', args);
  assert.equal(again.replayed, true);
  assert.equal(again.exploration.steps_used, 1);
  assert.deepEqual(again.discovery, saved.discovery);
  const resumed = await guest.call('life_next', { request_id: 'morning' });
  assert.deepEqual(resumed.discovery.index.works, index.works);
  assert.equal(resumed.discovery.index.works.length, 1);
  await guest.call('life_yield', identify(saved));
});

test('offline pages can be read before commit and only the reader keeps the bookmark and history', async (t) => {
  const base = openBase(t);
  const [reader, neighbor] = await addResidents(base.ctx, 2);
  const reading_hint = '先想想不同版本會不會影響閱讀';
  const guest = await timed(base, { resident_ids: [reader, neighbor], reading_hint });
  const first = await guest.call('life_next', { request_id: 'reader', resident_id: reader, capabilities: ['offline'] });
  assert.equal(first.discovery.reading_hint, reading_hint);
  const book = first.discovery.library.books.find((item) => item.kind === 'reading' && item.pages > 1);
  assert.ok(book);
  assert.deepEqual(first.discovery.library.bookmarks, []);
  const read = async (from, action_id) => {
    const prepared = await guest.call('life_prepare', {
      ...identify(from), action_id, kind: 'discover', intent: '讀一頁書', reason: '看看內容',
      tool: { action: 'library', book_id: book.id },
    });
    assert.equal(prepared.error, undefined);
    assert.equal(prepared.discovery, undefined);
    const { page_ref, text } = prepared.material;
    assert.ok(page_ref && text);
    const result = { lesson: { text: '記下這一頁的閱讀進度。', page_ref } };
    const receipt = await guest.call('life_commit', { ...identify(prepared), action_id, result });
    assert.equal(receipt.discovery.text, text);
    const lesson = await base.store.get('lessons', { id: receipt.lesson.id });
    assert.equal(lesson.source.verification, 'library_curated');
    return receipt;
  };
  const saved = await read(first, 'first-page');
  assert.equal(saved.accepted, true);
  assert.equal(saved.discovery.page, 1);
  assert.ok(saved.discovery.text);
  const continued = await read(saved.next, 'next-page');
  assert.equal(continued.discovery.page, 2);
  assert.equal(continued.exploration.web_used, 0);
  assert.equal(continued.next.discovery.history.find(({ action }) => action === 'library').text, continued.discovery.text);
  const [bookmark] = continued.next.discovery.library.bookmarks;
  assert.deepEqual([bookmark.book_id, bookmark.page], [book.id, 2]);
  await guest.call('life_yield', identify(continued));
  const other = await guest.call('life_next', { request_id: 'neighbor', resident_id: neighbor });
  assert.deepEqual(other.discovery.library.bookmarks, []);
  assert.equal(other.discovery.history.some(({ action }) => action === 'library'), false);
});

test('MCP search offers a reference and only a distinct open step returns an excerpt', async (t) => {
  const base = openBase(t);
  const page = { title: '森林', ns: 0, pageid: 45, timestamp: '2026-04-03T01:00:00Z' };
  const excerpt = '本機測試用文章節錄。';
  const requests = [];
  base.ctx.fetcher = async (url) => {
    const params = new URL(url).searchParams;
    requests.push(params.get('srsearch') ?? params.get('pageids'));
    if (params.has('srsearch')) return Response.json({ query: { search: [{ ...page, snippet: '摘要' }] } });
    return Response.json({ query: { pages: [{ ...page, revisions: [page], extract: excerpt }] } });
  };
  const guest = await timed(base, { search: true, web_limit: 2 });
  const first = await guest.call('life_next', { request_id: 'walk', capabilities: ['search'] });
  const prepare = (current, tool) => guest.call('life_prepare', {
    ...identify(current), action_id: tool.action, kind: 'discover', tool, intent: '森林的形成', reason: '想了解環境',
  });
  const preview = await prepare(first, { action: 'search', query: '森林', language: 'zh' });
  assert.equal(preview.discovery.text, undefined);
  assert.deepEqual(requests, ['森林']);
  const receipt = await guest.call('life_commit', { ...identify(preview), action_id: 'search', result: {} });
  const { result_id } = receipt.next.discovery.results[0];
  assert.equal(result_id, preview.discovery.results[0].result_id);
  const article = await prepare(receipt, { action: 'open', result_id });
  assert.equal(article.discovery.text, excerpt);
  const result = { lesson: { text: '資料來自節錄，需要其他來源佐證。' } };
  const saved = await guest.call('life_commit', { ...identify(article), action_id: 'open', result });
  assert.equal(saved.lesson.status, 'pending');
  assert.equal(saved.next.discovery.tools.includes('search'), false);
  assert.deepEqual(requests, ['森林', '45']);
});
