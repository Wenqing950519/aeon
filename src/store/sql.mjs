// Turns the record-based calls described in schema.mjs into SQL. Shared by every SQLite-based driver.
import { columnsOf, typeOf } from './schema.mjs';

const COMPARE = { gt: '>', gte: '>=', lte: '<=', ne: '<>' };
// D1 takes at most 100 parameters in one statement, so a longer list travels as one JSON text.
const MAX_LISTED = 40;

function columnType(table, column) {
  const type = typeOf(table, column);
  if (!type) throw new Error(`unknown column ${table}.${column}`);
  return type;
}

function encode(table, column, value) {
  const type = columnType(table, column);
  if (type === 'JSON') return JSON.stringify(value ?? null);
  if (type === 'BOOL') return value ? 1 : 0;
  return value ?? null;
}

export function decodeRow(table, row) {
  if (!row) return null;
  const decoded = {};
  for (const [column, value] of Object.entries(row)) {
    const type = columnType(table, column);
    if (type === 'JSON') decoded[column] = JSON.parse(value);
    else decoded[column] = type === 'BOOL' ? value === 1 : value;
  }
  return decoded;
}

const compileList = (column, wanted, is = 'IN') => (wanted.length > MAX_LISTED
  ? { sql: `${column} ${is} (SELECT value FROM json_each(?))`, params: [JSON.stringify(wanted)] }
  : { sql: `${column} ${is} (${wanted.map(() => '?').join(', ')})`, params: wanted });

function compileCondition(table, [column, wanted]) {
  const type = columnType(table, column);
  // An empty JSON column holds the text null, not SQL's NULL.
  if (wanted === null && type !== 'JSON') return { sql: `${column} IS NULL`, params: [] };
  if (type === 'JSON' && wanted?.ne !== undefined) return { sql: `${column} <> ?`, params: [encode(table, column, wanted.ne)] };
  if (type === 'JSON' || typeof wanted !== 'object') return { sql: `${column} = ?`, params: [encode(table, column, wanted)] };
  if (wanted.in) return compileList(column, wanted.in);
  if (wanted.nin) return compileList(column, wanted.nin, 'NOT IN');
  // Two of them together hold a value from both sides.
  const bounds = Object.entries(wanted);
  for (const [operator] of bounds) if (!COMPARE[operator]) throw new Error(`unknown operator ${operator}`);
  return { sql: bounds.map(([operator]) => `${column} ${COMPARE[operator]} ?`).join(' AND '), params: bounds.map(([, value]) => value) };
}

function compileWhere(table, where = {}) {
  const parts = Object.entries(where).map((entry) => compileCondition(table, entry));
  return {
    sql: parts.length ? ` WHERE ${parts.map((part) => part.sql).join(' AND ')}` : '',
    params: parts.flatMap((part) => part.params),
  };
}

function compileOrder(table, order = 'rowid') {
  const column = order.replace(/^-/, '');
  columnType(table, column);
  return ` ORDER BY ${column}${order.startsWith('-') ? ' DESC' : ''}`;
}

export function selectRows(table, { where, order, limit = -1, offset = 0, columns = Object.keys(columnsOf(table)), per } = {}) {
  columns.forEach((column) => columnType(table, column));
  const condition = compileWhere(table, where);
  if (per) {
    columnType(table, per);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('per-group query needs a positive limit');
    const sort = compileOrder(table, order) + ', rowid DESC';
    // Rank ids before projecting the potentially large supporting documents.
    const ranked = `SELECT rowid, ROW_NUMBER() OVER (PARTITION BY ${per}${sort}) AS position FROM ${table}${condition.sql}`;
    const sql = `SELECT ${columns.join(', ')} FROM ${table} WHERE rowid IN (SELECT rowid FROM (${ranked}) WHERE position <= ?)${sort}`;
    return { sql, params: [...condition.params, limit] };
  }
  const page = offset ? { sql: 'LIMIT ? OFFSET ?', params: [limit, offset] } : { sql: 'LIMIT ?', params: [limit] };
  return { sql: `SELECT ${columns.join(', ')} FROM ${table}${condition.sql}${compileOrder(table, order)} ${page.sql}`, params: [...condition.params, ...page.params] };
}

export function countRows(table, where) {
  const condition = compileWhere(table, where);
  return { sql: `SELECT COUNT(*) AS n FROM ${table}${condition.sql}`, params: condition.params };
}

export function countsBy(table, column, where, { first, per } = {}) {
  columnType(table, column);
  if (per) columnType(table, per);
  if (first !== undefined && !Number.isSafeInteger(first)) throw new Error('first is a number of characters');
  const condition = compileWhere(table, where);
  const value = first ? `substr(${column}, 1, ${first})` : column;
  return { sql: `SELECT ${value} AS value, ${per ? `${per} AS part, ` : ''}COUNT(*) AS n FROM ${table}${condition.sql} GROUP BY ${per ? '1, 2' : '1'}`, params: condition.params };
}

const toMap = (rows) => new Map(rows.map(({ value, n }) => [value, n]));

export const readCounts = (rows, { per } = {}) => (per ? new Map([...Map.groupBy(rows, ({ part }) => part)].map(([part, own]) => [part, toMap(own)])) : toMap(rows));

export function insertRows(table, rows) {
  const columns = Object.keys(columnsOf(table));
  const tuple = `(${columns.map(() => '?').join(', ')})`;
  return {
    sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${rows.map(() => tuple).join(', ')}`,
    params: rows.flatMap((row) => columns.map((column) => encode(table, column, row[column]))),
  };
}

export function keepRows(table, rows) {
  const { sql, params } = insertRows(table, rows);
  return { sql: `${sql} ON CONFLICT (id) DO NOTHING`, params };
}

// The rows of an attached copy instead of the present ones, in the same order.
export function takeRows({ table, where }) {
  const condition = compileWhere(table, where);
  const columns = Object.keys(columnsOf(table)).join(', ');
  return [
    { sql: `DELETE FROM main.${table}${condition.sql}`, params: condition.params },
    { sql: `INSERT INTO main.${table} (${columns}) SELECT ${columns} FROM copy.${table}${condition.sql} ORDER BY rowid`, params: condition.params },
  ];
}

export const WRITE = {
  insert: ({ table, row }) => insertRows(table, [row]),
  put({ table, row }) {
    const { sql, params } = insertRows(table, [row]);
    return { sql: sql.replace('INSERT INTO', 'INSERT OR REPLACE INTO'), params };
  },
  keep: ({ table, row }) => keepRows(table, [row]),
  update({ table, where, patch }) {
    const columns = Object.keys(patch);
    const condition = compileWhere(table, where);
    return {
      sql: `UPDATE ${table} SET ${columns.map((column) => `${column} = ?`).join(', ')}${condition.sql}`,
      params: [...columns.map((column) => encode(table, column, patch[column])), ...condition.params],
    };
  },
  delete({ table, where }) {
    const condition = compileWhere(table, where);
    return { sql: `DELETE FROM ${table}${condition.sql}`, params: condition.params };
  },
};
