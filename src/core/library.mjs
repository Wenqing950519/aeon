// Metadata, individual pages and personal bookmarks have separate tables. Browsing
// the shelf never loads a book body or another reader's progress.
import { hashOf } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { isInteger, onlyFields, readInteger, readText } from './input.mjs';
import { keepKeysOutOfContent } from './keys.mjs';
import { activeRow, catalogueRows, guardBook, loadPages, PAGE, progress, reserveId, saveMark, storeBook } from './library-data.mjs';
import { collection, example } from './library-shelf.mjs';
import { validateQuery } from './public-search.mjs';
import { newId } from './random.mjs';
import { ADMIN, requireAeonActive } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';
import { publicAddress } from './web-address.mjs';

const MAX_TEXT = 32000;
const LIMIT = 20;
const TOTAL = 500;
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

export function storedBook({ id, value }) {
  if (!customId(value?.id) || id !== value.id || !isInteger(value.pages, 0, Math.ceil(MAX_TEXT / PAGE))) {
    throw new AeonError('data_damaged');
  }
  return describe(value, value.id, value.pages);
}

async function findBook(store, id, tx) {
  if (!customId(id)) {
    const book = collection.find((entry) => entry.id === id);
    return book && { book };
  }
  const row = await activeRow(store, id, tx);
  return row && { book: storedBook(row), row };
}

function record(tx, kind, { id, title, kind: type, pages }, book_hash) {
  tx.event(AEON_LOG, { actor: ADMIN, kind, data: { book_id: id, title, kind: type, pages, ...(book_hash && { book_hash }) } });
}

export async function addBook(ctx, input) {
  daily(ctx);
  onlyFields(input, ['title', 'description', 'source', 'text', 'query']);
  keepKeysOutOfContent(input);
  const chars = [...readText(input, 'text', { max: MAX_TEXT, fallback: '' })];
  return transact(ctx, async (tx) => {
    const book = describe(input, newId(ctx, 'book'), Math.ceil(chars.length / PAGE));
    await requireAeonActive(tx);
    const { active, total } = await catalogueRows(tx.store, tx);
    if (active.length >= LIMIT) throw invalid('title', '目前可上架 20 項，請先下架其他項目。', 'would exceed the 20 active items allowed');
    if (total >= TOTAL) throw invalid('title', '已達館藏總上限 500 項，包含下架項目。', 'would exceed 500 items including archives');
    reserveId(tx, book.id);
    storeBook(tx, book, Array.from({ length: book.pages }, (_, i) => chars.slice(i * PAGE, (i + 1) * PAGE).join('')));
    record(tx, 'library_added', book, await hashOf({ book, text: chars.join('') }));
    return { book };
  });
}

export async function archiveBook(ctx, id, body) {
  daily(ctx);
  onlyFields(body, []);
  return transact(ctx, async (tx) => {
    await requireAeonActive(tx);
    const entry = await findBook(tx.store, id, tx);
    if (!entry) throw missing();
    const { book, row } = entry;
    if (book.builtin) throw invalid('title', '內建館藏不能下架。', 'cannot archive a built-in item');
    if (row.legacy) storeBook(tx, book, (await loadPages(tx.store, [row], tx))[0], tx.at);
    else tx.update('library_books', { id, archived_at: null }, { archived_at: tx.at });
    record(tx, 'library_archived', book);
    return { archived: true };
  });
}

async function booksOnShelf(store) {
  const { active } = await catalogueRows(store);
  return [...active.map(storedBook), ...collection];
}

const readable = (book) => book.kind === 'reading';

export async function listLibrary(ctx) {
  daily(ctx);
  const books = await booksOnShelf(ctx.store);
  return { books, progress: await progress(ctx.store, books.filter(readable)) };
}

export async function libraryView(store, { resident_id }) {
  const books = await booksOnShelf(store);
  if (!resident_id) throw new AeonError('life_scope');
  const marks = await progress(store, books.filter(readable), resident_id);
  const bookmarks = marks.map(({ book_id, page, at }) => ({ book_id, page, at }));
  return { books, bookmarks };
}

function checkReading(book) {
  if (!readable(book)) throw invalid('title', '這是搜尋入口，沒有館內讀本。', 'is a search resource with no local pages');
}

export async function libraryReading(tx, id) {
  daily(tx.ctx);
  const entry = await findBook(tx.store, id, tx);
  if (!entry) throw missing();
  const { book, row } = entry;
  checkReading(book);
  const pages = book.builtin ? [...example] : (await loadPages(tx.store, [row], tx))[0];
  return { book, pages };
}

export async function libraryReadings(store, tx) {
  const { active } = await catalogueRows(store);
  const rows = active.filter((row) => readable(storedBook(row)));
  for (const row of rows) guardBook(tx, row);
  const texts = await loadPages(store, rows);
  const readings = rows.map((row, i) => ({ book: storedBook(row), pages: texts[i] }));
  return readings.concat(collection.filter(readable).map((book) => ({ book, pages: [...example] })));
}

async function readPage(store, { book, row }, page, tx, promote) {
  checkReading(book);
  readInteger({ page }, 'page', { min: 1, max: book.pages });
  if (book.builtin) return example[page - 1];
  if (promote && row.legacy) {
    const [pages] = await loadPages(store, [row], tx);
    storeBook(tx, book, pages);
    return pages[page - 1];
  }
  const [[text]] = await loadPages(store, [row], tx, page);
  return text;
}

export async function previewBook(ctx, id, raw) {
  daily(ctx);
  const entry = await findBook(ctx.store, id);
  if (!entry) throw missing();
  const page = raw == null ? 1 : Number(raw);
  if (raw != null && !/^[1-9][0-9]*$/.test(raw)) throw invalid('頁碼', '請填正整數。', 'must be a positive integer');
  return { book: entry.book, page, text: await readPage(ctx.store, entry, page) };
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

// Bind an acknowledgement to one prepared reading. A different reservation,
// a handoff or a changed page cannot reuse it.
export const pageReference = ({ id, generation }, page) => hashOf({ id, generation, page });

export async function libraryPage(tx, life, row, promote = false) {
  daily(tx.ctx);
  const { resident_id } = life;
  if (!resident_id || row.resident_id !== resident_id || !row.id) throw new AeonError('life_scope');
  const { tool } = row.decision;
  const book_id = checkChoice(tool);
  const entry = await findBook(tx.store, book_id, tx);
  // An admin can withdraw a book between reservation and commit. Finish the
  // pending step without revealing a page or advancing the bookmark.
  if (!entry) return { action: 'library', status: 'failed', book_id, summary: '這本書已下架。' };
  const page = tool.page;
  const text = await readPage(tx.store, entry, page, tx, promote);
  const { title, pages, source } = entry.book;
  return { action: 'library', status: 'ok', title, book_id, page, pages, text, ...(source && { url: source }),
    summary: `讀了〈${title}〉第 ${page} 頁，共 ${pages} 頁。` };
}

export async function saveLibrary(tx, life, row) {
  const result = await libraryPage(tx, life, row, true);
  if (result.status === 'ok') await saveMark(tx, life.resident_id, result);
  return result;
}
