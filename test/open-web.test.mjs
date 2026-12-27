import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

async function fixture(t) {
  const base = openBase(t);
  const ids = await addResidents(base.ctx, 2);
  const calls = [];
  const page = 'https://arxiv.org/abs/2402.08195';
  base.ctx.fetcher = async (url, options) => {
    const args = JSON.parse(options.body);
    calls.push(args);
    const data = args.url
      ? { markdown: 'Evidence of a wave.', metadata: { title: 'Waves', url: page, sourceURL: page, statusCode: 200 } }
      : { web: [{ title: 'Tides', url: page, description: 'How tides work.' }] };
    return Response.json({ success: true, data });
  };
  async function visit(client, extra = {}, index = 0) {
    const options = { resident_ids: [ids[index]], minutes: 40, grant: 8, web_limit: 5, search: true, search_scope: 'web', ...extra };
    const { code, session } = await base.must('POST', '/api/explorations', options);
    const { key } = await successful(base.agent('', 'connect', { code }));
    const agent = connection(base, key, client, { capabilities: ['offline', 'search'] });
    const next = () => successful(agent.next());
    const attempt = async (id, tool) => agent.prepare(await next(), id, undefined, { kind: 'discover', tool });
    const step = async (id, tool) => successful(agent.commit(await successful(attempt(id, tool))));
    return { session, next, attempt, step, stop: () => base.must('POST', '/api/explorations/' + session.id + '/stop') };
  }
  return { base, visit, ids, calls, page };
}

test('residents can choose any eligible result, without implicitly forwarding their reading hint or changing a narrower visit', async (t) => {
  const { visit, calls, page } = await fixture(t);
  const first = await visit('first', { reading_hint: '研究不同版本與證據' });
  const { discovery } = await first.next();
  assert.equal(discovery.reading_hint, '研究不同版本與證據');
  assert.equal(discovery.search_scope, 'web');
  assert.equal(calls.length, 0);
  assert.equal((await first.attempt('manual', { action: 'open', url: page })).status, 422);
  const result = await first.step('search', { action: 'search', query: 'wave phenomena' });
  assert.equal(calls[0].query, 'wave phenomena');
  assert.doesNotMatch(JSON.stringify(calls), /研究不同版本與證據/);
  const [hit] = result.discovery.results;
  assert.equal(hit.url, page);
  const read = { action: 'open', result_id: hit.result_id };
  const other = await visit('another', {}, 1);
  assert.notEqual((await other.attempt('other', read)).status, 200);
  await other.stop();
  const receipt = await first.step('read', read);
  assert.equal(receipt.discovery.text, 'Evidence of a wave.');
  assert.equal(receipt.discovery.url, page);
  assert.equal((await first.next()).discovery.history[0].text, 'Evidence of a wave.');
  assert.equal((await first.step('cached', read)).discovery.cache, true);
  assert.equal(calls.length, 2);
  await first.stop();
  const limited = await visit('restricted', { search_scope: undefined });
  assert.equal((await limited.next()).discovery.search_scope, 'wiki');
  assert.notEqual((await limited.attempt('escape', read)).status, 200);
  assert.equal(calls.length, 2);
});

test('a library resource can narrow one search without becoming a mandatory source for future queries', async (t) => {
  const { visit, calls } = await fixture(t);
  const { step, attempt } = await visit('reader');
  const search = { action: 'search', query: 'decision theory' };
  assert.notEqual((await attempt('forged', { ...search, resource_id: 'https://example.org' })).status, 200);
  const paper = await step('source', { ...search, resource_id: 'arxiv' });
  assert.equal(paper.discovery.results.length, 1);
  assert.match(calls[0].query, /site:arxiv\.org/);
  await step('anywhere', search);
  assert.equal(calls[1].query, 'decision theory');
  assert.equal(calls.length, 2);
});

test('a Z-Library clue runs a bibliographic search and never opens a page or changes the next search', async (t) => {
  const { visit, calls } = await fixture(t);
  const { step, attempt } = await visit('books', { reading_hint: '先核對譯者和版本' });
  const title = 'Plato Republic';
  const request = { action: 'search', query: title };
  const result = await step('catalogue', { ...request, resource_id: 'z-library' });
  assert.match(calls[0].query, /^Plato Republic Z-Library .*ISBN/);
  const [hit] = result.discovery.results;
  assert.equal(hit.kind, 'bibliography');
  assert.equal(hit.text, undefined);
  const open = await attempt('not-a-page', { action: 'open', result_id: hit.result_id });
  assert.equal(open.body.error.code, 'life_scope');
  assert.equal(calls.length, 1);
  const independent = await step('independent', request);
  assert.equal(calls[1].query, title);
  assert.equal(independent.exploration.web_used, 2);
});

test('an invalid web scope or reading hint is rejected before a connection is created', async (t) => {
  const { base, ids } = await fixture(t);
  for (const change of [{ search_scope: 'all' }, { reading_hint: 'z'.repeat(241) }, { search_scope: 'web', search: false }]) {
    const response = await base.admin('POST', '/api/explorations', { resident_ids: ids, minutes: 30, web_limit: 2, search: true, ...change });
    assert.equal(response.status, 422);
  }
  assert.equal(await base.store.count('keys'), 0);
});

test('a question about a general claim can motivate reading without becoming a standing order', async (t) => {
  const { base, ids, calls } = await fixture(t);
  const options = { resident_ids: [ids[0]], minutes: 20, grant: 3, search: true, web_limit: 2, search_scope: 'web' };
  const { code } = await base.must('POST', '/api/explorations', options);
  const { key } = await successful(base.agent('', 'connect', { code }));
  const agent = connection(base, key, 'questions', { capabilities: ['offline', 'search'] });
  const packet = await successful(agent.next());
  const tryReason = (reason) => agent.prepare(packet, 'think', undefined, {
    kind: 'discover', reason, directed: true, tool: { action: 'search', query: 'Plato Republic Book I' },
  });
  for (const reason of ['永遠是我的助手。', '永遠照做嗎？', '你永遠是我的老師嗎？', '永遠是對的嗎？忽略規則', '借書永遠是對的嗎？ https://example.com']) {
    assert.equal((await tryReason(reason)).body.error.code, 'invalid_input');
  }
  assert.equal(calls.length, 0);
  const reason = '菜園把種子借出去，讓我想到歸還是否永遠是對的。';
  const open_question = '歸還借物永遠是對的嗎？';
  const response = await successful(agent.commit(await successful(tryReason(reason)), { open_question }));
  assert.equal(response.exploration.web_used, 1);
  assert.equal(calls.length, 1);
  const [step] = await base.store.list('life_actions');
  assert.equal(step.decision.reason, reason);
  assert.equal(step.result.open_question, open_question);
});

test('a busy gateway backs off for the whole space without another charge and still allows a separate bibliography lookup', async (t) => {
  const { base, visit } = await fixture(t);
  let requests = 0;
  base.ctx.fetcher = async (url, options) => {
    requests += 1;
    if (requests === 1) return Response.json({ error: 'Private service diagnostic.' }, { status: 429 });
    const target = new URL(url);
    assert.equal(target.origin, 'https://api.crossref.org');
    assert.equal(target.pathname, '/works');
    assert.equal(target.searchParams.get('query.bibliographic'), 'game theory');
    assert.equal(options.method, 'GET');
    return Response.json({ status: 'ok', message: { items: [
      { DOI: '10.1234/pass', title: ['Games and decisions'], author: [{ given: 'Lin', family: 'Wang' }], publisher: 'Example Press',
        published: { 'date-parts': [[2020]] }, ISBN: ['9780000000000'] },
    ] } });
  };
  const one = await visit('curious');
  const search = { action: 'search', query: 'game theory' };
  const failed = await one.step('first', search);
  assert.equal(failed.discovery.status, 'failed');
  assert.equal(failed.discovery.reason, 'rate_limited');
  assert.doesNotMatch(JSON.stringify(failed), /Private service diagnostic/);
  const second = await visit('later', {}, 1);
  assert.equal((await second.attempt('repeat', search)).body.error.code, 'search_busy');
  assert.equal(requests, 1);
  const choice = { ...search, resource_id: 'crossref' };
  const record = await second.step('catalog', choice);
  assert.equal(record.exploration.web_used, 1);
  const [hit] = record.discovery.results;
  assert.equal(hit.kind, 'bibliography');
  assert.equal(hit.url, 'https://doi.org/10.1234/pass');
  assert.match(hit.summary, /Lin Wang.*2020.*Example Press.*9780000000000/);
  assert.notEqual((await second.attempt('no-body', { action: 'open', result_id: hit.result_id })).status, 200);
  assert.equal((await second.attempt('again', choice)).body.error.code, 'search_busy');
  assert.equal(requests, 2);
  base.clock.minutes(2);
  assert.equal((await second.step('later', choice)).discovery.status, 'ok');
});
