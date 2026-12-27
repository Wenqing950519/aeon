// The catalogue and frozen texts are private data. Validate them in the staged
// tables, without opening any address or reading from the current collection.
import { ensure } from './backup-says.mjs';
import { hashOf, sameValue } from './canonical.mjs';
import { verifyCorpus } from './corpus.mjs';
import { isCopy } from './identity.mjs';
import { isInteger, isObject, lengthOf } from './input.mjs';
import { storedBook } from './library.mjs';
import { PAGE } from './library-data.mjs';
import { collection } from './library-shelf.mjs';
import { rowsBy, rowsById } from './lookup.mjs';

const oldShelf = 'library:book:';
const oldArchive = 'library:archive:';
const oldPage = 'library:page:';

async function checkBooks({ rows, next, tally }) {
  const keys = rows.flatMap(({ id }) => [oldShelf + id, oldArchive + id]);
  const legacy = await rowsBy(next, 'settings', { key: 'key', values: keys });
  for (const row of rows) {
    const book = storedBook(row);
    ensure(sameValue(row.value, book));
    // A book promoted from the old shelf has no digest in the log. Its original
    // settings are kept, including the time of an earlier withdrawal.
    const old = legacy.get(oldArchive + book.id) ?? legacy.get(oldShelf + book.id);
    if (old) {
      const { archived_at, ...original } = old.value;
      ensure(sameValue(book, original) && (!archived_at || row.archived_at === archived_at));
      tally.promoted += book.pages;
    } else tally.books++;
    if (row.archived_at && !old?.value.archived_at) tally.archives++;
    tally.pages += book.pages;
  }
}

const booksOf = (next, rows) => rowsById(next, 'library_books', rows.map((row) => row.book_id));

async function checkPages({ rows, next, tally }) {
  const books = await booksOf(next, rows);
  const legacy = tally.promoted ? await rowsBy(next, 'settings', { key: 'key', values: rows.map(({ id }) => oldPage + id) }) : new Map();
  for (const { id, book_id, page, text } of rows) {
    const book = books.get(book_id)?.value;
    ensure(id === book_id + ':' + page && isInteger(page, 1, book?.pages));
    const original = legacy.get(oldPage + id);
    ensure(isInteger(lengthOf(text), original || page === book.pages ? 1 : PAGE, PAGE));
    if (original) {
      ensure(original.value === text);
      tally.promoted--;
    }
  }
  // The key is unique and every page is in range. Zero at the end proves none is missing.
  tally.pages -= rows.length;
}

async function checkMarks({ rows, next }) {
  const [books, people] = await Promise.all([
    booksOf(next, rows), rowsById(next, 'residents', rows.map((row) => row.resident_id), ['id']),
  ]);
  for (const { id, resident_id, book_id, page } of rows) {
    const book = books.get(book_id)?.value ?? collection.find((item) => item.id === book_id);
    ensure(id === book_id + ':' + resident_id && isInteger(page, 1, book?.pages));
    ensure(people.has(resident_id) && !isCopy(resident_id));
  }
}

// A version 5 notebook only held the last twelve works. The original, verified
// actions still contain everything required to recover older notes and results.
function workOf({ id, resident_id, action_id, decision, result, committed_at }) {
  const item = result?.discovery;
  if (item?.status !== 'ok' || !['note', 'compute'].includes(item.action)) return null;
  ensure(decision.kind === 'discover' && result.verification === 'discovery');
  const { action, title, text, data, program } = decision.tool;
  ensure(committed_at && result.outcome === 'ok' && item.work_id === id && action === item.action);
  const trace = { id, action_id, session: decision.origin?.exploration ?? null, date: committed_at, title };
  const value = action === 'note' ? { ...trace, text }
    : { ...trace, text: item.summary, computation: { program, data, output: item.output } };
  if (action === 'note') ensure(sameValue(value, item.work));
  return { id, resident_id, value };
}

export function recoverWorks(actions, tally) {
  const works = actions.map(workOf).filter(Boolean);
  if (tally.legacy) return works;
  tally.works += works.length;
  return [];
}

async function checkWorks({ rows, next, tally }) {
  const actions = await rowsById(next, 'life_actions', rows.map(({ id }) => id), ['id', 'resident_id', 'action_id', 'decision', 'result', 'committed_at']);
  // The migration also preserves older notebook-only rows. Only the original
  // owner's matching entry can stand in for a missing historical action.
  const old = rows.filter(({ id }) => !actions.has(id));
  const keys = old.map(({ resident_id }) => 'notebook:' + resident_id);
  const books = await rowsBy(next, 'settings', { key: 'key', values: keys });
  const people = await rowsById(next, 'residents', old.map(({ resident_id }) => resident_id), ['id']);
  for (const row of rows) {
    const { id, resident_id, value } = row;
    if (actions.has(id)) {
      ensure(sameValue(row, workOf(actions.get(id))));
      tally.works--;
    } else {
      const book = books.get('notebook:' + resident_id)?.value;
      ensure(people.has(resident_id) && !isCopy(resident_id) && book?.resident_id === resident_id);
      ensure(value.id === id && typeof value.title === 'string' && typeof value.text === 'string');
      ensure(book.works.some((entry) => sameValue(entry, value)));
    }
  }
}

async function checkCorpusPages({ rows, next }) {
  const owners = await rowsById(next, 'corpora', rows.map((page) => page.corpus_id), ['id']);
  ensure(rows.every((page) => owners.has(page.corpus_id)));
}

export const READING_CHECKS = {
  library_books: checkBooks, library_pages: checkPages, library_marks: checkMarks, works: checkWorks,
  corpora: ({ rows }) => ensure(rows.every((row) => isObject(row.value))), corpus_pages: checkCorpusPages,
};

async function followBooks(next, entries) {
  const ids = entries.map(({ data }) => data.book_id);
  const [books, pages] = await Promise.all([
    rowsById(next, 'library_books', ids), next.list('library_pages', { where: { book_id: { in: ids } }, order: 'page' }),
  ]);
  const byBook = Map.groupBy(pages, (item) => item.book_id);
  for (const { data } of entries) {
    const book = books.get(data.book_id)?.value;
    const text = (byBook.get(data.book_id) ?? []).map((page) => page.text).join('');
    ensure(book && data.book_hash === await hashOf({ book, text }));
  }
}

async function followArchives(next, tally, entries) {
  const ids = entries.map(({ data }) => data.book_id);
  const books = await rowsById(next, 'library_books', ids, ['id', 'archived_at']);
  const keys = ids.map((id) => oldArchive + id);
  const old = await rowsBy(next, 'settings', { key: 'key', values: keys });
  for (const { data: { book_id }, at } of entries) {
    const legacy = old.get(oldArchive + book_id)?.value;
    const saved = books.get(book_id) ?? legacy;
    ensure(saved?.archived_at === at);
    if (!legacy) tally.archives--;
  }
}

// An old library_added had no digest and may still refer only to settings.
const BATCH = 16; // each title brings all of its pages
export async function followReadings(next, tally, events) {
  const added = events.filter(({ kind, data }) => kind === 'library_added' && 'book_hash' in data);
  for (let i = 0; i < added.length; i += BATCH) await followBooks(next, added.slice(i, i + BATCH));
  tally.books -= added.length;
  const archived = events.filter(({ kind }) => kind === 'library_archived');
  if (archived.length) await followArchives(next, tally, archived);
  const frozen = events.filter(({ kind }) => kind === 'corpus_frozen');
  const corpora = await rowsById(next, 'corpora', frozen.map(({ data }) => data.corpus_id));
  for (const { data, at } of frozen) {
    const row = corpora.get(data.corpus_id);
    ensure(row && row.corpus_hash === data.corpus_hash && row.value.pages === data.pages && row.created_at === at);
    ensure(await verifyCorpus(next, row));
  }
  tally.corpora += frozen.length;
}
