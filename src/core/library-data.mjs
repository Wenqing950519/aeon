// Existing databases are backfilled on upgrade. An older backup can also be
// restored afterwards: read it in place and promote an item on its first write.
import { AeonError } from './errors.mjs';
import { isInteger, lengthOf } from './input.mjs';

export const PAGE = 1200;
const prefix = (start) => ({ key: { gt: start, lte: start + '~' } });
const shelf = 'library:book:';
const archive = 'library:archive:';
const pageKey = (id) => 'library:page:' + id;
const markPrefix = (id) => 'library:mark:' + id + ':';
const damaged = () => new AeonError('data_damaged');

// Physical rows take precedence over preserved keys, including after withdrawal.
export async function catalogueRows(store, tx) {
  const [active, archived, old, removed] = await store.readAll([
    { table: 'library_books', where: { archived_at: null }, order: '-rowid' },
    { table: 'library_books', where: { archived_at: { gt: '' } }, columns: ['id'] },
    { table: 'settings', where: prefix(shelf), order: '-rowid' },
    { table: 'settings', where: prefix(archive), columns: ['key'] },
  ]);
  if (tx) {
    tx.require('library_books', { archived_at: null }, active.length);
    tx.require('library_books', {}, active.length + archived.length);
    tx.require('settings', prefix(shelf), old.length);
    tx.require('settings', prefix(archive), removed.length);
  }
  const ids = new Set([...active, ...archived].map(({ id }) => id));
  for (const { key } of removed) ids.add(key.slice(archive.length));
  for (const { key, value } of old) {
    const id = key.slice(shelf.length);
    if (!ids.has(id)) active.push({ id, value, legacy: true });
    ids.add(id);
  }
  return { active, total: ids.size };
}

export function guardBook(tx, row) {
  if (!tx) return;
  if (row.legacy) {
    tx.require('library_books', { id: row.id }, 0);
    tx.require('settings', { key: archive + row.id }, 0);
    tx.require('settings', { key: shelf + row.id, value: row.value });
  } else tx.require('library_books', row);
}

export async function activeRow(store, id, tx) {
  let row = await store.get('library_books', { id });
  if (!row) {
    const old = await store.get('settings', { key: shelf + id });
    if (!old || await store.get('settings', { key: archive + id })) return null;
    row = { id, value: old.value, legacy: true };
  }
  if (row.archived_at != null) return null;
  guardBook(tx, row);
  return row;
}

export function storeBook(tx, book, pages, archived_at = null) {
  const { id } = book;
  tx.require('library_books', { id }, 0);
  tx.insert('library_books', { id, value: book, archived_at });
  for (const [i, text] of pages.entries()) {
    tx.insert('library_pages', { id: id + ':' + (i + 1), book_id: id, page: i + 1, text });
  }
}

export function reserveId(tx, id) {
  for (const key of [shelf + id, archive + id]) tx.require('settings', { key }, 0);
}

// A search batches the shelf in one trip. A reading loads just its chosen
// page. A snapshot or legacy promotion pins every source page in the commit.
export async function loadPages(store, rows, tx, page) {
  if (!rows.length) return [];
  const ids = [];
  const keys = [];
  for (const { id, legacy, value } of rows) {
    if (!legacy) ids.push(id);
    else for (let i = 0; i < (page ? 1 : value.pages); i++) keys.push(pageKey(id + ':' + (page ?? i + 1)));
  }
  const requests = [];
  if (ids.length) requests.push({ table: 'library_pages', where: { book_id: { in: ids }, ...(page && { page }) } });
  if (keys.length) requests.push({ table: 'settings', where: { key: { in: keys } } });
  const results = requests.length ? (await store.readAll(requests)).flat() : [];
  const byId = new Map(results.map((item) => [item.key ?? item.id, item]));
  return rows.map(({ id, legacy, value }) => {
    return Array.from({ length: page ? 1 : value.pages }, (_, j) => {
      const number = page ?? j + 1;
      const key = id + ':' + number;
      const item = byId.get(legacy ? pageKey(key) : key);
      if (!item || (!legacy && (item.book_id !== id || item.page !== number))) throw damaged();
      const text = legacy ? item.value : item.text;
      if (!text || typeof text !== 'string' || lengthOf(text) > PAGE) throw damaged();
      tx?.require(legacy ? 'settings' : 'library_pages', item);
      return text;
    });
  });
}

export async function progress(store, readings, reader) {
  const pages = new Map(readings.map((book) => [book.id, book.pages]));
  const ids = [...pages.keys()];
  const where = { book_id: { in: ids }, ...(reader && { resident_id: reader }) };
  const legacy = reader ? [{ key: { in: ids.map((id) => markPrefix(id) + reader) } }] : ids.map((id) => prefix(markPrefix(id)));
  const [current, ...old] = await store.readAll([{ table: 'library_marks', where },
    ...legacy.map((where) => ({ table: 'settings', where }))]);
  const found = new Map();
  for (const { key, value } of old.flat()) {
    if (key === markPrefix(value?.book_id) + value?.resident_id) found.set(key.slice('library:mark:'.length), value);
  }
  for (const item of current) found.set(item.id, item);
  return [...found.values()].flatMap(({ resident_id, book_id, page, at }) => {
    if (!resident_id || (reader && resident_id !== reader) || !pages.has(book_id)
      || !isInteger(page, 1, pages.get(book_id)) || !Number.isFinite(Date.parse(at))) return [];
    return [{ resident_id, book_id, page, at }];
  });
}

export async function saveMark(tx, resident_id, { book_id, page }) {
  const id = book_id + ':' + resident_id;
  const row = await tx.store.get('library_marks', { id });
  const at = tx.at;
  if (row) tx.update('library_marks', row, { page, at });
  else {
    tx.require('library_marks', { id }, 0);
    tx.insert('library_marks', { id, resident_id, book_id, page, at });
  }
}
