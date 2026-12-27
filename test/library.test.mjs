import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase, ORIGIN } from './helpers.mjs';
import { libraryView, planLibrary, saveLibrary } from '../src/core/library.mjs';
import { transact } from '../src/core/tx.mjs';

const route = '/api/library';
const see = (base, suffix = '') => base.must('GET', route + suffix);
const shelve = async (base, input) => (await base.must('POST', route, input)).book;
const remove = (base, id) => base.must('POST', route + '/' + id + '/archive', {});
const reading = (book_id, page) => ({ action: 'library', book_id, ...(page !== undefined && { page }) });

test('the catalogue distinguishes previews from public search starting points', async (t) => {
  const base = openBase(t);
  const { books, progress } = await see(base);
  assert.deepEqual(progress, []);
  const first = books.find((b) => b.kind === 'reading');
  assert.ok(first.pages > 1 && first.builtin);
  assert.equal((await see(base, '/' + first.id)).page, 1);
  for (const id of ['arxiv', 'open-library', 'gutenberg', 'mit-ocw', 'z-library']) {
    const entry = books.find((b) => b.id === id);
    assert.equal(entry.kind, 'resource');
    assert.equal(entry.pages, 0);
    if (id === 'z-library') {
      assert.equal(entry.source, '');
      assert.equal(entry.domain, '');
      assert.match(entry.query, /Z-Library.*書名/);
    } else assert.equal(entry.domain, new URL(entry.source).hostname);
  }
  assert.equal((await base.admin('GET', route + '/arxiv')).status, 422);
  assert.equal((await base.admin('POST', route + '/' + first.id + '/archive', {})).status, 422);
  assert.equal((await base.admin('GET', route + '/missing')).status, 404);
});

test('daily library endpoints require admin access and never open inside research', async (t) => {
  const base = openBase(t);
  const { space } = await base.must('POST', '/api/spaces', { name: '分區' });
  const { id } = await shelve(base, { title: '一本書', text: '第一頁' });
  for (const [method, suffix] of [['GET', ''], ['GET', '/' + id], ['POST', ''], ['POST', '/' + id + '/archive']]) {
    const headers = { origin: ORIGIN, 'x-aeon': '1', 'x-aeon-space': space.id };
    const response = await base.handle(new Request(ORIGIN + route + suffix, { method, headers, body: method === 'GET' ? undefined : '{}' }));
    assert.equal((await response.json()).error.code, 'daily_only');
  }
  const denied = await base.handle(new Request(ORIGIN + route, { headers: { authorization: 'unavailable' } }));
  assert.equal((await denied.json()).error.code, 'admin_only');
  assert.equal((await see(base, '/' + id)).text, '第一頁');
});

test('custom readings are paginated without breaking Unicode, dropping text or copying it into listings or events', async (t) => {
  const base = openBase(t);
  const text = '頁'.repeat(1199) + '📖\n' + '這是一段館藏。'.repeat(4399) + '這是一段館藏';
  assert.equal([...text].length, 32000);
  const source = 'https://openlibrary.org/';
  const book = await shelve(base, { title: '大書', text, source });
  assert.equal(book.kind, 'reading');
  assert.equal(book.builtin, false);
  assert.equal(book.source, source);
  assert.ok(book.pages >= 20);
  let read = '';
  for (let i = 1; i <= book.pages; i++) {
    const item = await see(base, '/' + book.id + '?page=' + i);
    assert.deepEqual(item.book, book);
    assert.equal(item.page, i);
    assert.ok([...item.text].length <= 1200 && item.text.isWellFormed());
    read += item.text;
  }
  assert.equal(read, text);
  for (const page of ['0', '-1', '1.5', 'NaN', '1e0', book.pages + 1]) {
    assert.equal((await base.admin('GET', route + '/' + book.id + '?page=' + page)).status, 422);
  }
  const before = await see(base);
  assert.deepEqual(before.progress, []);
  assert.ok(!JSON.stringify(before).includes('這是一段館藏'));
  assert.deepEqual(await remove(base, book.id), { archived: true });
  assert.equal((await base.admin('GET', route + '/' + book.id)).status, 404);
  assert.ok(!(await see(base)).books.some((b) => b.id === book.id));
  const { events } = await base.must('GET', '/api/aeon/events');
  assert.deepEqual(events.map((event) => event.kind), ['library_added', 'library_archived']);
  assert.ok(!JSON.stringify(events).includes('這是一段館藏'));
});

test('custom resource domains come solely from safe addresses, and search terms remain public', async (t) => {
  const base = openBase(t);
  const source = 'https://OpenLibrary.org/search';
  const entry = await shelve(base, { title: '線索', source, query: '版本史' });
  assert.equal(entry.domain, 'openlibrary.org');
  assert.equal(entry.query, '版本史');
  assert.equal(entry.kind, 'resource');
  assert.deepEqual((await see(base)).books.find((b) => b.id === entry.id), entry);
  for (const input of [
    { text: ' ' }, { source: 'http://openlibrary.org/' }, { source: 'https://127.0.0.1/', text: '短文' },
    { source, domain: 'other.org' }, { source, query: 'https://openlibrary.org/' },
    { source, text: '內容', query: '線索' }, { text: '界'.repeat(32001) }, { source, builtin: true },
  ]) {
    assert.equal((await base.admin('POST', route, { title: '測試', ...input })).status, 422);
  }
});

async function readers(t) {
  const base = openBase(t);
  const [a, b] = (await addResidents(base.ctx, 2)).map((resident_id) => ({ resident_id }));
  const view = (life) => libraryView(base.store, life);
  const prepare = (life, tool) => transact(base.ctx, async (tx) => planLibrary(tx, life, tool, await view(life)));
  const commit = (life, tool, resident_id = life.resident_id) => transact(base.ctx, (tx) =>
    saveLibrary(tx, life, { id: 'read', resident_id, decision: { tool } }));
  return { base, a, b, view, prepare, commit };
}

test('only committed pages update a personal bookmark, retained across sessions and never shared with another resident', async (t) => {
  const { base, a, b, view, prepare, commit } = await readers(t);
  const { id } = await shelve(base, { title: '選讀', text: '一'.repeat(1200) + '二'.repeat(1200) + '三' });
  const tool = await prepare(a, reading(id));
  assert.deepEqual(tool, reading(id, 1));
  assert.deepEqual((await view(a)).bookmarks, []);
  const result = await commit(a, tool);
  assert.equal(result.text, '一'.repeat(1200));
  assert.equal(result.status, 'ok');
  const mark = { book_id: id, page: 1, at: new Date(base.clock.now).toISOString() };
  assert.deepEqual((await view(a)).bookmarks, [mark]);
  assert.deepEqual((await view(b)).bookmarks, []);
  assert.deepEqual((await see(base)).progress, [{ resident_id: a.resident_id, ...mark }]);
  const again = { ...a, session: { id: 'another' } };
  assert.equal((await prepare(again, reading(id))).page, 2);
  assert.equal((await prepare(b, reading(id))).page, 1);
  assert.equal((await commit(again, await prepare(again, reading(id, 3)))).text, '三');
  assert.equal((await prepare(a, reading(id))).page, 3);
  await commit(a, await prepare(a, reading(id, 1)));
  for (const invalid of [reading('arxiv'), reading(id, 4), reading(id, 0), reading(id, 1.5), { ...tool, resident_id: b.resident_id }]) {
    await assert.rejects(prepare(a, invalid));
  }
  await assert.rejects(commit(a, tool, b.resident_id), { code: 'life_scope' });
  await assert.rejects(commit(a, reading(id, 5)));
  await remove(base, id);
  await assert.rejects(prepare(a, tool));
  assert.equal((await commit(a, tool)).status, 'failed');
  assert.deepEqual((await view(a)).bookmarks, []);
  assert.deepEqual((await see(base)).progress, []);
});

test('a backup retains text and bookmarks without reopening a withdrawn book', async (t) => {
  const { base, a, prepare, commit } = await readers(t);
  const book = await shelve(base, { title: '小冊', text: '文'.repeat(1200) + '最後一段' });
  const withdrawn = await shelve(base, { title: '下架測試', text: '下架仍保存' });
  for (const entry of [book, withdrawn]) await commit(a, await prepare(a, reading(entry.id, entry.pages)));
  await remove(base, withdrawn.id);
  const backup = await base.must('GET', '/api/aeon/export');
  const target = openBase(t);
  await target.must('POST', '/api/aeon/import', { backup });
  assert.deepEqual(await see(target), await see(base));
  assert.equal((await see(target, '/' + book.id + '?page=2')).text, '最後一段');
  assert.equal((await target.admin('GET', route + '/' + withdrawn.id)).status, 404);
  assert.equal((await target.store.get('library_pages', { book_id: withdrawn.id, page: 1 })).text, '下架仍保存');
  assert.equal((await target.store.get('library_marks', { book_id: withdrawn.id, resident_id: a.resident_id })).page, 1);
  assert.ok((await target.store.get('library_books', { id: withdrawn.id })).archived_at);
  assert.equal((await target.store.list('settings')).filter(({ key }) => key.startsWith('library:')).length, 0);
  const { bookmarks } = await libraryView(target.store, a);
  assert.deepEqual(bookmarks.map((b) => [b.book_id, b.page]), [[book.id, 2]]);
});

test('a legacy catalogue and bookmark survive a read, a second read and a withdrawal without rewriting the backup keys', async (t) => {
  const { base, a, b, view, prepare, commit } = await readers(t);
  const id = 'book_abcdefghij';
  const book = { id, title: '舊刊', pages: 2, source: '', builtin: false, kind: 'reading', description: '' };
  const mark = { book_id: id, resident_id: a.resident_id, page: 1, at: new Date(base.clock.now).toISOString() };
  const legacy = [['book:' + id, book], ['page:' + id + ':1', '一'.repeat(1200)], ['page:' + id + ':2', '二'],
    ['mark:' + id + ':' + a.resident_id, mark]];
  await base.store.commit(legacy.map(([suffix, value]) => ({ op: 'insert', table: 'settings', row: { key: 'library:' + suffix, value } })));
  assert.deepEqual((await view(a)).books[0], book);
  assert.equal((await prepare(a, reading(id))).page, 2);
  assert.equal((await prepare(b, reading(id))).page, 1);
  for (let n = 0; n < 2; n++) assert.equal((await commit(a, await prepare(a, reading(id)))).text, '二');
  assert.equal(await base.store.count('library_pages', { book_id: id }), 2);
  assert.equal(await base.store.count('library_marks', { book_id: id }), 1);
  assert.deepEqual((await see(base)).progress, [{ ...mark, page: 2 }]);
  await remove(base, id);
  assert.equal((await base.admin('GET', route + '/' + id)).status, 404);
  assert.ok(!(await view(a)).books.some((entry) => entry.id === id));
  for (const [suffix, value] of legacy) assert.deepEqual((await base.store.get('settings', { key: 'library:' + suffix })).value, value);
});

test('two concurrent additions cannot overfill the shelf, and archiving releases an active slot', async (t) => {
  const base = openBase(t);
  const input = { title: '目錄', source: 'https://openlibrary.org/' };
  for (let i = 0; i < 19; i++) await shelve(base, { ...input, title: '入口 ' + i });
  const both = await Promise.all([1, 2].map(() => base.admin('POST', route, input)));
  assert.deepEqual(both.map(({ status }) => status).sort(), [200, 422]);
  const active = (await see(base)).books.filter((b) => !b.builtin);
  assert.equal(active.length, 20);
  await remove(base, active[0].id);
  const next = await shelve(base, input);
  assert.notEqual(next.id, active[0].id);
});

test('restoring into a new instance cannot reuse an archived identifier or its old bookmarks', async (t) => {
  const base = openBase(t);
  const input = { title: '來源', source: 'https://openlibrary.org/' };
  const archived = await shelve(base, input);
  await remove(base, archived.id);
  const target = openBase(t);
  await target.must('POST', '/api/aeon/import', { backup: await base.must('GET', '/api/aeon/export') });
  // Rewind the deterministic generator so its first proposal collides.
  target.ctx.random = openBase(t).ctx.random;
  const after = await shelve(target, input);
  assert.notEqual(after.id, archived.id);
});
