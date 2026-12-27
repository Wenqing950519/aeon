// A snapshot owns the text it cites. Public addresses are provenance only.
import { hashOf } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { isInteger, isObject, lengthOf, onlyFields, readList, readObject, readText } from './input.mjs';
import { keepKeysOutOfContent } from './keys.mjs';
import { libraryReading } from './library.mjs';
import { newId } from './random.mjs';
import { ADMIN, requireAeonActive } from './settings.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';
import { publicAddress } from './web-address.mjs';

const BOOKS = 32;
const PAGE = 1200;
const MAX_TEXT = 128_000;
const EXCERPT = 480;
const invalid = (field, zh, en) => new AeonError('invalid_input', { field, zh, en });
const missing = () => new AeonError('not_found', { zh: '固定教材', en: 'frozen corpus' });
const isCorpusId = (id) => typeof id === 'string' && /^cor_[a-z2-7]{10}$/.test(id);
const pageId = (id, book, page) => [id, book, page].join(':');
const descriptor = ({ id, corpus_hash, created_at, value: { name, books, pages } }) => ({ id, corpus_hash, created_at, name, books, pages });

function utc(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(date)) return null;
  const ms = Date.parse(date);
  return Number.isFinite(ms) && isoTime(ms) === date.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z') ? isoTime(ms) : null;
}

function documentReading(input, index) {
  const doc = readObject(input, index);
  onlyFields(doc, ['title', 'text', 'source', 'fetched_at']);
  const title = readText(doc, 'title', { max: 80 });
  const chars = [...readText(doc, 'text', { max: MAX_TEXT, keepWhitespace: true })];
  const raw = readText(doc, 'source', { max: 500, fallback: '' });
  const source = raw ? publicAddress(raw) : '';
  if (source === null) throw invalid('source', '請填寫公開的 HTTPS 網址。', 'must be a public HTTPS address');
  const date = readText(doc, 'fetched_at', { max: 24, fallback: '' });
  const fetched_at = source || date ? utc(date) : '';
  if (fetched_at === null) throw invalid('fetched_at', '請填寫取得網頁內容的世界標準時間。', 'must be a UTC timestamp ending in Z');
  const pages = [];
  for (let start = 0; start < chars.length; start += PAGE) pages.push(chars.slice(start, start + PAGE).join(''));
  return { book: { id: 'doc_' + (index + 1), title, source, fetched_at }, pages };
}

// An unsafe string can straddle a page boundary, including in an older book.
function checkText(text) {
  if (!text.isWellFormed() || readText({ text }, 'text', { max: MAX_TEXT, keepWhitespace: true }) !== text) {
    throw invalid('text', '請移除不完整或無法顯示的文字。', 'must be well-formed, visible Unicode');
  }
  keepKeysOutOfContent(text);
}

// Preserve the administrator's order, including page boundaries. The label,
// snapshot id and creation time can differ between otherwise identical trials.
const digest = (books, content) => hashOf({ format: 1, books, pages: content.map(({ text }) => text) });

async function saveSnapshot(tx, name, readings) {
  const id = newId(tx.ctx, 'cor');
  const books = [];
  const content = [];
  for (const { book, pages } of readings) {
    checkText(pages.join(''));
    books.push({ id: book.id, title: book.title, source: book.source, fetched_at: book.fetched_at ?? '', pages: pages.length });
    pages.forEach((text, index) => {
      const page = index + 1;
      content.push({ id: pageId(id, book.id, page), book_id: book.id, page, text });
    });
  }
  const pages = content.length;
  keepKeysOutOfContent({ name, books });
  const corpus_hash = await digest(books, content);
  const row = { id, corpus_hash, created_at: tx.at, value: { name, books, pages } };
  tx.insert('corpora', row);
  for (const page of content) tx.insert('corpus_pages', { ...page, corpus_id: id });
  tx.event(AEON_LOG, { actor: ADMIN, kind: 'corpus_frozen', data: { corpus_id: id, corpus_hash, pages } });
  return { corpus: descriptor(row) };
}

export async function freezeCorpus(ctx, input) {
  onlyFields(input, ['name', 'book_ids', 'documents']);
  keepKeysOutOfContent(input);
  const name = readText(input, 'name', { max: 80 });
  const ids = readList(input, 'book_ids', { max: BOOKS, fallback: [] }).map((id) => readText({ id }, 'id', { max: 80 }));
  if (ctx.research && ids.length) throw new AeonError('daily_only');
  if (new Set(ids).size !== ids.length) throw invalid('book_ids', '同一本讀本只能選一次。', 'must contain distinct readings');
  const documents = readList(input, 'documents', { max: BOOKS - ids.length, fallback: [] });
  if (!ids.length && !documents.length) throw invalid('documents', '請至少選一本讀本或提供一篇文章。', 'requires a reading or a document');
  const manual = documents.map((_, i) => documentReading(documents, i));
  return transact(ctx, async (tx) => {
    await requireAeonActive(tx);
    const shelf = await Promise.all(ids.map((id) => libraryReading(tx, id)));
    return saveSnapshot(tx, name, [...shelf, ...manual]);
  });
}

function validBook(book) {
  if (!isObject(book)) return false;
  onlyFields(book, ['id', 'title', 'source', 'fetched_at', 'pages']);
  if (typeof book.id !== 'string' || !/^[a-z0-9_-]{1,80}$/.test(book.id)) return false;
  if (readText(book, 'title', { max: 80 }) !== book.title || !isInteger(book.pages, 1, Math.ceil(MAX_TEXT / PAGE))) return false;
  if (book.source !== '' && (!book.source || publicAddress(book.source) !== book.source)) return false;
  if (book.source && book.id.startsWith('doc_') && !book.fetched_at) return false;
  return book.fetched_at === '' || Boolean(utc(book.fetched_at));
}

function validMetadata(row) {
  if (!isCorpusId(row?.id) || !utc(row.created_at) || !isObject(row.value)) return false;
  const { name, books, pages } = row.value;
  onlyFields(row.value, ['name', 'books', 'pages']);
  keepKeysOutOfContent(row.value);
  if (readText(row.value, 'name', { max: 80 }) !== name || !Array.isArray(books) || !isInteger(books.length, 1, BOOKS)) return false;
  if (!books.every(validBook) || new Set(books.map((book) => book.id)).size !== books.length) return false;
  return books.reduce((count, book) => count + book.pages, 0) === pages;
}

function orderedContent(row, rows) {
  if (rows.length !== row.value.pages) return null;
  const byId = new Map(rows.map((item) => [item.id, item]));
  const content = [];
  for (const book of row.value.books) {
    const start = content.length;
    for (let page = 1; page <= book.pages; page++) {
      const id = pageId(row.id, book.id, page);
      const item = byId.get(id);
      if (item?.corpus_id !== row.id || item.book_id !== book.id || item.page !== page) return null;
      if (typeof item.text !== 'string' || !item.text || lengthOf(item.text) > PAGE) return null;
      content.push({ id, book_id: book.id, page, text: item.text });
    }
    checkText(content.slice(start).map((item) => item.text).join(''));
  }
  return content;
}

// The same checks guard restore and runtime reads. Do not rely on row order
// surviving a backup, and do not substitute today's book for a missing page.
async function checkedContent(store, row, supplied) {
  try {
    if (!validMetadata(row)) return null;
    const rows = supplied ?? await store.list('corpus_pages', { where: { corpus_id: row.id } });
    const content = orderedContent(row, rows);
    return content && await digest(row.value.books, content) === row.corpus_hash ? content : null;
  } catch (error) {
    if (error instanceof AeonError && error.code === 'invalid_input') return null;
    throw error;
  }
}

export async function verifyCorpus(store, row) {
  return Boolean(await checkedContent(store, row));
}

export async function listCorpora(ctx) {
  const rows = await ctx.store.list('corpora', { order: '-rowid' });
  return { corpora: rows.map(descriptor) };
}

export async function readCorpus(ctx, id) {
  const row = isCorpusId(id) && await ctx.store.get('corpora', { id });
  if (!row) throw missing();
  const content = await checkedContent(ctx.store, row);
  if (!content) throw new AeonError('data_damaged');
  return { corpus: { ...descriptor(row), content } };
}

// Adjacent pairs let a short Chinese topic match inside a longer sentence.
function queryTerms(query) {
  const words = String(query ?? '').toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}]+/gu) ?? [];
  const terms = new Set();
  for (const word of words) {
    terms.add(word);
    if (/^\p{Script=Han}/u.test(word)) {
      const chars = [...word];
      for (let i = 1; i < chars.length && terms.size < 64; i++) terms.add(chars[i - 1] + chars[i]);
    }
    if (terms.size >= 64) break;
  }
  return [...terms].sort((a, b) => b.length - a.length);
}

function rank(item, book, terms) {
  const title = book.title.toLowerCase();
  const body = item.text.toLowerCase();
  let offset = -1;
  let score = 0;
  for (const term of terms) {
    if (title.includes(term)) score += 2;
    const match = body.indexOf(term);
    if (match < 0) continue;
    score += 1;
    if (offset === -1) offset = match;
  }
  return { item, book, score, offset };
}

function excerpt({ item, book, offset }) {
  const chars = [...item.text];
  const start = Math.max(0, Math.min(chars.length - EXCERPT, [...item.text.slice(0, Math.max(0, offset))].length - 100));
  return { ...item, title: book.title, source: book.source, fetched_at: book.fetched_at, text: chars.slice(start, start + EXCERPT).join('') };
}

function contextOf(corpus, terms) {
  const books = new Map(corpus.books.map((book) => [book.id, book]));
  const ranked = corpus.content.map((item) => rank(item, books.get(item.book_id), terms)).sort((a, b) => b.score - a.score);
  const hits = ranked[0].score ? ranked.filter(({ score }) => score) : ranked;
  return { corpus_id: corpus.id, corpus_hash: corpus.corpus_hash, excerpts: hits.slice(0, 4).map(excerpt) };
}

export async function corpusContext(store, corpusId, query) {
  if (!corpusId) return null;
  const { corpus } = await readCorpus({ store }, corpusId);
  return contextOf(corpus, queryTerms(query));
}

// An inherited reading can differ per seat. Group small collections together
// and stream larger ones independently so their full texts never accumulate.
export async function corpusContexts(store, ids, query) {
  const wanted = [...new Set(ids)];
  const result = new Map();
  if (!wanted.length) return result;
  if (wanted.length === 1) {
    result.set(wanted[0], await corpusContext(store, wanted[0], query));
    return result;
  }
  const records = await store.list('corpora', { where: { id: { in: wanted } } });
  if (records.length !== wanted.length) throw missing();
  const terms = queryTerms(query);
  const pageBudget = Math.ceil(MAX_TEXT / PAGE) * 8;
  let next = 0;
  while (next < records.length) {
    const first = next++;
    let count = records[first].value.pages;
    while (next < records.length && count + records[next].value.pages <= pageBudget) count += records[next++].value.pages;
    const batch = records.slice(first, next);
    const pages = await store.list('corpus_pages', { where: { corpus_id: { in: batch.map((row) => row.id) } } });
    const grouped = Map.groupBy(pages, (page) => page.corpus_id);
    for (const row of batch) {
      const content = await checkedContent(store, row, grouped.get(row.id) ?? []);
      if (!content) throw new AeonError('data_damaged');
      result.set(row.id, contextOf({ ...descriptor(row), content }, terms));
    }
  }
  return result;
}
