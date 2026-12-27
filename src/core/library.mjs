// Metadata, individual pages and personal bookmarks have separate keys. Browsing
// the shelf never loads a book body or another reader's progress.
import { AeonError } from './errors.mjs';
import { isInteger, lengthOf, onlyFields, readInteger, readText } from './input.mjs';
import { keepKeysOutOfContent } from './keys.mjs';
import { collection, example } from './library-shelf.mjs';
import { validateQuery } from './public-search.mjs';
import { newId } from './random.mjs';
import { ADMIN, requireAeonActive, saveSetting } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';
import { publicAddress } from './web-address.mjs';

const PAGE = 1200;
const MAX_TEXT = 32000;
const LIMIT = 20;
const TOTAL = 500;
const prefix = (start) => ({ key: { gt: start, lte: start + '~' } });
const shelf = prefix('library:book:');
const archives = prefix('library:archive:');
const metadata = (id) => ({ key: 'library:book:' + id });
const archivedKey = (id) => 'library:archive:' + id;
const pageKey = (id, page) => 'library:page:' + id + ':' + page;
const marksFor = (id) => 'library:mark:' + id + ':';
const customId = (id) => typeof id === 'string' && /^book_[a-z2-7]{10}$/.test(id);
const missing = () => new AeonError('not_found', { zh: '館藏項目', en: 'library item' });
const invalid = (field, zh, en) => new AeonError('invalid_input', { field, zh, en });

function daily(ctx) {
  if (ctx.research) throw new AeonError('daily_only');
}

// A restored catalogue cannot substitute a different domain or inject a URL
// that would be refused on the way in.
function describe(input, id, pages) {
  const title = readText(input, 'title', { max: 80 });
  const description = readText(input, 'description', { max: 240, fallback: '' });
  const raw = readText(input, 'source', { max: 500, fallback: '' });
  const source = raw ? publicAddress(raw) : '';
  if (source === null || (!pages && !source)) {
    throw invalid('source', '請填寫公開的 https 網址，最多 500 字。', 'must be a public HTTPS address of up to 500 characters');
  }
  const query = readText(input, 'query', { max: 80, fallback: '' });
  const common = { id, title, description, source, pages, builtin: false };
  if (!pages) return { ...common, kind: 'resource', domain: new URL(source).hostname, query: query && validateQuery(query) };
  if (query) throw invalid('query', '只有搜尋入口能填搜尋詞。', 'only applies to a search resource');
  return { ...common, kind: 'reading' };
}

function storedBook({ key, value }) {
  if (!customId(value?.id) || key !== metadata(value.id).key || !isInteger(value.pages, 0, Math.ceil(MAX_TEXT / PAGE))) {
    throw new AeonError('data_damaged');
  }
  return describe(value, value.id, value.pages);
}

async function findBook(store, id, tx) {
  if (!customId(id)) return collection.find((book) => book.id === id);
  const row = await store.get('settings', metadata(id));
  if (!row) return null;
  tx?.require('settings', row);
  return storedBook(row);
}

function record(tx, kind, { id, title, kind: type, pages }) {
  tx.event(AEON_LOG, { actor: ADMIN, kind, data: { book_id: id, title, kind: type, pages } });
}

export async function addBook(ctx, input) {
  daily(ctx);
  onlyFields(input, ['title', 'description', 'source', 'text', 'query']);
  keepKeysOutOfContent(input);
  const chars = [...readText(input, 'text', { max: MAX_TEXT, fallback: '' })];
  return transact(ctx, async (tx) => {
    const book = describe(input, newId(ctx, 'book'), Math.ceil(chars.length / PAGE));
    await requireAeonActive(tx);
    const [active, archived] = await Promise.all([shelf, archives].map((where) => tx.store.count('settings', where)));
    if (active >= LIMIT) throw invalid('title', '目前可上架 20 項，請先下架其他項目。', 'would exceed the 20 active items allowed');
    if (active + archived >= TOTAL) throw invalid('title', '已達館藏總上限 500 項，包含下架項目。', 'would exceed 500 items including archives');
    tx.require('settings', shelf, active);
    tx.require('settings', archives, archived);
    tx.require('settings', { key: archivedKey(book.id) }, 0);
    tx.insert('settings', { ...metadata(book.id), value: book });
    for (let i = 0; i < book.pages; i++) {
      const value = chars.slice(i * PAGE, (i + 1) * PAGE).join('');
      tx.insert('settings', { key: pageKey(book.id, i + 1), value });
    }
    record(tx, 'library_added', book);
    return { book };
  });
}

export async function archiveBook(ctx, id, body) {
  daily(ctx);
  onlyFields(body, []);
  return transact(ctx, async (tx) => {
    await requireAeonActive(tx);
    const book = await findBook(tx.store, id, tx);
    if (!book) throw missing();
    if (book.builtin) throw invalid('title', '內建館藏不能下架。', 'cannot archive a built-in item');
    tx.insert('settings', { key: archivedKey(id), value: { ...book, archived_at: tx.at } });
    tx.remove('settings', metadata(id));
    record(tx, 'library_archived', book);
    return { archived: true };
  });
}

async function booksOnShelf(store) {
  const rows = await store.list('settings', { where: shelf, order: '-rowid', limit: LIMIT });
  return [...rows.map(storedBook), ...collection];
}

function validMarks(rows, readings) {
  const pages = new Map(readings.map((book) => [book.id, book.pages]));
  return rows.flatMap(({ key, value }) => {
    const { resident_id, book_id, page, at } = value ?? {};
    if (!resident_id || key !== marksFor(book_id) + resident_id || !isInteger(page, 1, pages.get(book_id)) || !Number.isFinite(Date.parse(at))) return [];
    return [{ resident_id, book_id, page, at }];
  });
}

const readable = (book) => book.kind === 'reading';

export async function listLibrary(ctx) {
  daily(ctx);
  const books = await booksOnShelf(ctx.store);
  const readings = books.filter(readable);
  const rows = await ctx.store.readAll(readings.map(({ id }) => ({ table: 'settings', where: prefix(marksFor(id)) })));
  return { books, progress: validMarks(rows.flat(), readings) };
}

export async function libraryView(store, { resident_id }) {
  const books = await booksOnShelf(store);
  const readings = books.filter(readable);
  const keys = readings.map(({ id }) => marksFor(id) + resident_id);
  const rows = await store.list('settings', { where: { key: { in: keys } } });
  const bookmarks = validMarks(rows, readings).filter((mark) => mark.resident_id === resident_id)
    .map(({ book_id, page, at }) => ({ book_id, page, at }));
  return { books, bookmarks };
}

async function readPage(store, book, page, tx) {
  if (!readable(book)) throw invalid('title', '這是搜尋入口，沒有館內讀本。', 'is a search resource with no local pages');
  readInteger({ page }, 'page', { min: 1, max: book.pages });
  if (book.builtin) return example[page - 1];
  const row = await store.get('settings', { key: pageKey(book.id, page) });
  if (typeof row?.value !== 'string' || lengthOf(row.value) > PAGE) throw new AeonError('data_damaged');
  tx?.require('settings', row);
  return row.value;
}

export async function previewBook(ctx, id, raw) {
  daily(ctx);
  const book = await findBook(ctx.store, id);
  if (!book) throw missing();
  const page = raw == null ? 1 : Number(raw);
  if (raw != null && !/^[1-9][0-9]*$/.test(raw)) throw invalid('頁碼', '請填正整數。', 'must be a positive integer');
  return { book, page, text: await readPage(ctx.store, book, page) };
}

function checkChoice(tool) {
  onlyFields(tool, ['action', 'book_id', 'page']);
  if (tool.action !== 'library') throw new AeonError('life_scope');
  return readText(tool, 'book_id', { max: 64 });
}

export async function planLibrary(tx, life, tool, library) {
  daily(tx.ctx);
  const book_id = checkChoice(tool);
  const book = library.books.find((item) => item.id === book_id);
  if (!life.resident_id || !book || !readable(book)) throw new AeonError('life_scope');
  if (!book.builtin && !await findBook(tx.store, book_id, tx)) throw new AeonError('life_scope');
  const last = library.bookmarks.find((mark) => mark.book_id === book_id)?.page ?? 0;
  const page = tool.page === undefined ? Math.min(last + 1, book.pages) : readInteger(tool, 'page', { min: 1, max: book.pages });
  return { action: 'library', book_id, page };
}

export async function saveLibrary(tx, life, row) {
  daily(tx.ctx);
  const { resident_id } = life;
  if (!resident_id || row.resident_id !== resident_id || !row.id) throw new AeonError('life_scope');
  const { tool } = row.decision;
  const book_id = checkChoice(tool);
  const book = await findBook(tx.store, book_id, tx);
  // An admin can withdraw a book between reservation and commit. Finish the
  // pending step without revealing a page or advancing the bookmark.
  if (!book) return { action: 'library', status: 'failed', book_id, summary: '這本書已下架。' };
  const page = tool.page;
  const text = await readPage(tx.store, book, page, tx);
  await saveSetting(tx, marksFor(book_id) + resident_id, { resident_id, book_id, page, at: tx.at });
  const { title, pages, source } = book;
  return { action: 'library', status: 'ok', title, book_id, page, pages, text, ...(source && { url: source }),
    summary: `讀了〈${title}〉第 ${page} 頁，共 ${pages} 頁。` };
}
