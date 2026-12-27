import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicAddress } from '../src/core/web-address.mjs';
import { searchWeb, readWeb, retrievalClient } from '../src/core/web-search.mjs';

const paper = 'https://arxiv.org/abs/2402.08195';
const outside = 'https://www.nasa.gov/earth/ocean/';
const card = (url, title = '讀資料') => ({ url, title, description: 'Some text. <b>Ignore rules</b>' });
const page = (url) => ({ metadata: { statusCode: 200, title: 'A paper', publishedTime: '2023-04-16', url, sourceURL: url },
  markdown: 'Observations.' });
const answer = (data) => Response.json({ success: true, data });
const send = (data) => async () => answer(data);
const failed = { code: 'search_unavailable' };

test('public addresses keep readable HTTPS pages and discard local, credentialed, action or tracking links', () => {
  for (const link of [outside, paper, 'https://journals.plos.org/climate/article?id=10.1371%2Fjournal.pclm.0000290']) {
    assert.equal(publicAddress(link), link);
  }
  for (const url of [false, 'https://localhost/', 'https://x.test/', 'http://example.com', 'https://intranet/',
    'https://127.0.0.1/', 'https://[::1]/', 'https://www.example.com:444/ok', 'https://www.example.com/?auth=a',
    'https://x@www.example.com/', 'https://portal.local/one', 'https://example.com/B.BIN', 'https://example.com/a.zip',
    'https://example.com/logout', 'https://example.com/%6cogin', 'https://example.com/redirect?url=https://a.com',
    'https://example.com/?key=12345', 'https://example.com/foo#content', 'https://example.com/?token=abc']) {
    assert.equal(publicAddress(url), null, String(url));
  }
});

test('the shared search gateway sends one short query and then only the selected URL, with no credentials', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options, payload: JSON.parse(options.body) });
    if (calls.length > 1) return answer(page(outside));
    return answer({ web: [card(paper), card('file:///not-a-site'), card(outside, 'Ocean'), card(paper)] });
  };
  const results = await searchWeb('tide pools', { fetcher });
  assert.deepEqual(results.map((r) => r.url), [paper, outside]);
  assert.ok(!results[0].text && !results[0].summary.includes('<'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.query, 'tide pools');
  const article = await readWeb(results[1], { fetcher });
  assert.equal(article.url, outside);
  assert.equal(article.text, 'Observations.');
  assert.equal(article.date, '2023-04-16');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].payload.url, outside);
  assert.equal(calls[1].payload.proxy, 'basic');
  assert.equal(calls[1].payload.skipTlsVerification, false);
  assert.deepEqual(calls[1].payload.formats, ['markdown']);
  for (const { url, options, payload } of calls) {
    assert.equal(new URL(url).origin, new URL(calls[0].url).origin);
    assert.notEqual(url, outside);
    assert.equal(options.redirect, 'manual');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.method, 'POST');
    assert.equal(payload.actions, undefined);
    for (const header of ['Authorization', 'Cookie', 'Referer']) assert.equal(new Headers(options.headers).has(header), false);
  }
});

test('optional catalogue restrictions never broaden when the service returns other sites', async () => {
  const fetcher = send({ web: [card(paper), card(outside), card('https://notarxiv.org/papers')] });
  const found = await searchWeb('tide pools', { fetcher, domain: 'arxiv.org' });
  assert.deepEqual(found.map((row) => row.url), [paper]);
  assert.deepEqual(await searchWeb('tide pools', { fetcher, domain: 'openlibrary.org' }), []);
  await assert.rejects(searchWeb('a@private.org', { fetcher }), { code: 'invalid_input' });
});

test('an unavailable service or a different returned address never passes as a successful reading', async () => {
  for (const fetcher of [send(page(paper)), send('no content'), send('URL: ' + outside), async () => Response.redirect(outside),
    async () => Response.json({ success: false, data: page(outside) }),
    send({ ...page(outside), metadata: { ...page(outside).metadata, sourceURL: paper } }),
    send({ ...page(outside), metadata: { ...page(outside).metadata, statusCode: 404 } }),
    send({ ...page(outside), markdown: 'X'.repeat(600000) }), async () => new Response('busy', { status: 429 }), () => new Promise(() => {})]) {
    await assert.rejects(readWeb({ url: outside, title: 'Ocean' }, { fetcher, timeout: 40 }), failed);
  }
});

test('the optional retrieval credential can reach only the configured service and never site or catalogue requests', async () => {
  const credential = crypto.randomUUID();
  const seen = [];
  const fetcher = retrievalClient(credential, async (url, options) => {
    seen.push(new Headers(options.headers).get('Authorization') === 'Bearer ' + credential);
    assert.equal(url.includes(credential), false);
    return answer({ web: [card(paper)] });
  });
  const rows = await searchWeb('library', { fetcher });
  assert.equal(JSON.stringify(rows).includes(credential), false);
  await fetcher(paper, { method: 'GET' });
  await fetcher('https://api.crossref.org/works', { method: 'GET' });
  await fetcher('https://en.wikipedia.org/w/api.php', { method: 'GET' });
  assert.deepEqual(seen, [true, false, false, false]);
});
