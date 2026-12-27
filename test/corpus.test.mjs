import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashOf } from '../src/core/canonical.mjs';
import { corpusContext, freezeCorpus, listCorpora, readCorpus, verifyCorpus } from '../src/core/corpus.mjs';
import { forSpace } from '../src/core/spaces.mjs';
import { openBase, ORIGIN } from './helpers.mjs';

const doc = { title: '產品說明', text: '照明用具的測試報告', source: 'https://example.org/report', fetched_at: '2026-12-01T00:00:00Z' };
const fixture = { name: '年末對照', documents: [doc] };

test('only the admin may create or inspect snapshots and even the admin cannot replace or delete one', async (t) => {
  const base = openBase(t);
  const path = '/api/corpora';
  const body = JSON.stringify(fixture);
  const denied = await base.handle(new Request(ORIGIN + path, { method: 'POST', body }));
  assert.equal((await denied.json()).error.code, 'bad_origin');
  const { corpus } = await base.must('POST', path, fixture);
  const detail = path + '/' + corpus.id;
  for (const [method, route] of [['GET', path], ['GET', detail], ['POST', path]]) {
    const headers = { authorization: 'unavailable', origin: ORIGIN, 'x-aeon': '1' };
    const result = await base.handle(new Request(ORIGIN + route, { method, headers, ...(method === 'POST' && { body }) }));
    assert.equal((await result.json()).error.code, 'admin_only');
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal((await base.admin(method, detail, fixture)).status, 405);
  }
  assert.deepEqual(await base.must('GET', path), { corpora: [corpus] });
  const { corpus: saved } = await base.must('GET', detail);
  assert.equal(saved.content[0].text, doc.text);
  assert.equal(saved.corpus_hash, corpus.corpus_hash);
});

test('freezing copies exact pages from the active shelf, with a digest and no text in the event', async (t) => {
  const base = openBase(t);
  const { ctx, store } = base;
  const text = '樹'.repeat(1199) + '🌾開花結果';
  const { book } = await base.must('POST', '/api/library', { title: '植物', text });
  const input = { ...fixture, book_ids: [book.id, 'editions'] };
  const { corpus } = await freezeCorpus(ctx, input);
  assert.equal(corpus.pages, 6);
  assert.equal(corpus.books[0].id, book.id);
  assert.equal(corpus.books[2].source, doc.source);
  assert.match(corpus.corpus_hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(await listCorpora(ctx), { corpora: [corpus] });
  const [{ data }] = await store.list('events', { where: { kind: 'corpus_frozen' } });
  assert.deepEqual(data, { corpus_id: corpus.id, corpus_hash: corpus.corpus_hash, pages: 6 });
  await base.must('POST', '/api/library/' + book.id + '/archive', {});
  await assert.rejects(freezeCorpus(ctx, input), { code: 'not_found' });
  const { corpus: { content } } = await readCorpus(ctx, corpus.id);
  assert.equal(content[0].text + content[1].text, text);
  assert.equal(content[1].page, 2);
  assert.equal(content[1].text, '開花結果');
  assert.equal(content.at(-1).text, doc.text);
  assert.equal((await store.list('corpora')).length, 1);
});

test('a withdrawal before commit cannot leave a half-frozen collection', async (t) => {
  const base = openBase(t);
  const { book } = await base.must('POST', '/api/library', { title: '暫存', text: '本次撤下' });
  const store = {
    ...base.store,
    async commit(operations) {
      await base.must('POST', '/api/library/' + book.id + '/archive', {});
      return base.store.commit(operations);
    },
  };
  await assert.rejects(freezeCorpus({ ...base.ctx, store }, { ...fixture, book_ids: [book.id] }), { code: 'not_found' });
  for (const table of ['corpora', 'corpus_pages']) assert.equal(await store.count(table, {}), 0);
  assert.equal(await store.count('events', { kind: 'corpus_frozen' }), 0);
});

test('the full allowed collection is searchable to the end, with overflow rejected instead of truncated', async (t) => {
  const { ctx, store } = openBase(t);
  const text = 'a'.repeat(127_996) + '夜間照明';
  const documents = Array.from({ length: 31 }, (_, i) => ({ title: '附錄' + i, text: '一般說明' }));
  documents.push({ title: '第 32 篇', text });
  const { corpus } = await freezeCorpus(ctx, { name: '全書', documents });
  const result = await corpusContext(store, corpus.id, '夜間照明');
  const [found] = result.excerpts;
  assert.equal(found.book_id, corpus.books.at(-1).id);
  assert.equal(found.page, 107);
  assert.match(found.text, /夜間照明$/u);
  await assert.rejects(freezeCorpus(ctx, { ...fixture, documents: [...documents, doc] }), { code: 'invalid_input' });
  await assert.rejects(freezeCorpus(ctx, { ...fixture, documents: [{ ...doc, text: text + '多' }] }), { code: 'invalid_input' });
  assert.equal(await store.count('corpora', {}), 1);
});

test('digest is reproducible across times, names and spaces, with isolated content and no daily reads in research', async (t) => {
  const base = openBase(t);
  const { ctx } = base;
  const { space } = await base.must('POST', '/api/spaces', { name: '不同紀元' });
  const other = forSpace(ctx, [space], space.id);
  const { corpus: original } = await freezeCorpus(ctx, fixture);
  base.clock.minutes(10);
  assert.deepEqual(await listCorpora(other), { corpora: [] });
  await assert.rejects(readCorpus(other, original.id), { code: 'not_found' });
  await assert.rejects(corpusContext(other.store, original.id, ''), { code: 'not_found' });
  await assert.rejects(freezeCorpus(other, { ...fixture, book_ids: ['editions'] }), { code: 'daily_only' });
  const { corpus: copy } = await freezeCorpus(other, { ...fixture, name: '新的名稱' });
  assert.notEqual(copy.id, original.id);
  assert.notEqual(copy.created_at, original.created_at);
  assert.equal(copy.corpus_hash, original.corpus_hash);
  const { corpus: changed } = await freezeCorpus(other, { ...fixture, documents: [{ ...doc, text: '改寫' }] });
  assert.notEqual(changed.corpus_hash, copy.corpus_hash);
  const { corpus: moved } = await freezeCorpus(other, { ...fixture, documents: [{ ...doc, source: 'https://example.org/elsewhere' }] });
  assert.notEqual(moved.corpus_hash, copy.corpus_hash);
  assert.deepEqual(await listCorpora(ctx), { corpora: [original] });
});

test('bounded excerpts identify a relevant frozen page even near its end', async (t) => {
  const { ctx, store } = openBase(t);
  const text = '🪴'.repeat(2300) + '保固六年，含必要零件。' + '🌾'.repeat(4500);
  const { corpus } = await freezeCorpus(ctx, { ...fixture, documents: [doc, { title: '規格總表', text }] });
  const result = await corpusContext(store, corpus.id, '查詢保固期限');
  assert.equal(result.corpus_hash, corpus.corpus_hash);
  assert.equal(result.corpus_id, corpus.id);
  assert.ok(result.excerpts.length <= 4);
  const first = result.excerpts[0];
  assert.match(first.text, /保固六年/);
  assert.ok([...first.text].length <= 480);
  assert.equal(first.page, 2);
  const { corpus: { content } } = await readCorpus(ctx, corpus.id);
  assert.equal(first.id, content[2].id);
  assert.equal(content.slice(1).map((row) => row.text).join(''), text);
  assert.deepEqual(await corpusContext(store, corpus.id, '查詢保固期限'), result);
  assert.equal(await corpusContext(store, null, ''), null);
});

test('no empty, duplicated, secret-bearing or live inputs, and no partial writes while paused', async (t) => {
  const base = openBase(t);
  const { ctx } = base;
  const bad = [{ name: '空白' }, { ...fixture, book_ids: ['editions', 'editions'] }, { ...fixture, book_ids: ['crossref'] },
    { ...fixture, corpus_hash: 'forged' }, { ...fixture, book_ids: [{}] }];
  for (const patch of [{ text: '' }, { text: 'a\ud800' }, { text: 'aeon_' + 'a'.repeat(32) }, { source: 'https://127.0.0.1/' },
    { source: 'https://example.org/?token=gone' }, { fetched_at: '' }, { fetched_at: '2026-02-31T00:00:00Z' }, { system: true }]) {
    bad.push({ ...fixture, documents: [{ ...doc, ...patch }] });
  }
  for (const input of bad) await assert.rejects(freezeCorpus(ctx, input), { code: 'invalid_input' });
  await base.must('POST', '/api/aeon/pause', {});
  await assert.rejects(freezeCorpus(ctx, fixture), { code: 'aeon_paused' });
  assert.deepEqual(await listCorpora(ctx), { corpora: [] });
  assert.equal(await ctx.store.count('corpus_pages', {}), 0);
});

test('corrupt pages cannot be restored or read as verified evidence', async (t) => {
  const { ctx, store } = openBase(t);
  const { corpus } = await freezeCorpus(ctx, fixture);
  const row = await store.get('corpora', { id: corpus.id });
  const [page] = await store.list('corpus_pages');
  assert.equal(await verifyCorpus(store, row), true);
  assert.equal(await verifyCorpus(store, { ...row, value: null }), false);
  assert.equal(await verifyCorpus(store, { ...row, corpus_hash: '0'.repeat(64) }), false);
  await store.commit([{ op: 'update', table: 'corpus_pages', where: { id: page.id }, patch: { text: '改寫' }, expect: 1 }]);
  assert.equal(await verifyCorpus(store, row), false);
  await assert.rejects(readCorpus(ctx, corpus.id), { code: 'data_damaged' });
  await assert.rejects(corpusContext(store, corpus.id, '改寫'), { code: 'data_damaged' });
});

test('restoring untrusted content checks each whole document even when a newly computed digest matches', async (t) => {
  const { ctx, store } = openBase(t);
  const { corpus } = await freezeCorpus(ctx, { ...fixture, documents: [{ ...doc, text: '甲'.repeat(1201) }] });
  const row = await store.get('corpora', { id: corpus.id });
  const items = await store.list('corpus_pages', { order: 'page' });
  const pages = items.map(({ text }) => text);
  const digest = () => hashOf({ format: 1, books: corpus.books, pages });
  assert.equal(await digest(), corpus.corpus_hash);
  pages[0] = '甲'.repeat(1195) + 'aeon_';
  pages[1] = 'a'.repeat(32);
  const imported = { list: async () => items.map((item, i) => ({ ...item, text: pages[i] })) };
  assert.equal(await verifyCorpus(imported, { ...row, corpus_hash: await digest() }), false);
});
