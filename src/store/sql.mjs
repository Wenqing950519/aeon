// Turns the record-based calls described in schema.mjs into SQL. Shared by every SQLite-based driver.
import { TABLES } from './schema.mjs';

const COMPARE = { gt: '>', lte: '<=', ne: '<>' };
// D1 takes at most 100 parameters in one statement, so a longer list travels as one JSON text.
const MAX_LISTED = 40;

function columnType(table, column) {
  const type = TABLES[table]?.[column];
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
  for (const [column, type] of Object.entries(TABLES[table])) {
    if (!(column in row)) continue;
    const value = row[column];
    if (type === 'JSON') decoded[column] = JSON.parse(value);
    else decoded[column] = type === 'BOOL' ? value === 1 : value;
  }
  return decoded;
}

const compileList = (column, wanted) => (wanted.length > MAX_LISTED
  ? { sql: `${column} IN (SELECT value FROM json_each(?))`, params: [JSON.stringify(wanted)] }
  : { sql: `${column} IN (${wanted.map(() => '?').join(', ')})`, params: wanted });

function compileCondition(table, [column, wanted]) {
  const type = columnType(table, column);
  // An empty JSON column holds the text null, not SQL's NULL.
  if (wanted === null && type !== 'JSON') return { sql: `${column} IS NULL`, params: [] };
  if (type === 'JSON' || typeof wanted !== 'object') return { sql: `${column} = ?`, params: [encode(table, column, wanted)] };
  if (wanted.in) return compileList(column, wanted.in);
  const [[operator, value]] = Object.entries(wanted);
  if (!COMPARE[operator]) throw new Error(`unknown operator ${operator}`);
  return { sql: `${column} ${COMPARE[operator]} ?`, params: [value] };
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
  if (column !== 'rowid') columnType(table, column);
  return ` ORDER BY ${column}${order.startsWith('-') ? ' DESC' : ''}`;
}

export function selectRows(table, { where, order, limit = -1, columns } = {}) {
  columns?.forEach((column) => columnType(table, column));
  const condition = compileWhere(table, where);
  return { sql: `SELECT ${columns?.join(', ') ?? '*'} FROM ${table}${condition.sql}${compileOrder(table, order)} LIMIT ?`, params: [...condition.params, limit] };
}

export function countRows(table, where) {
  const condition = compileWhere(table, where);
  return { sql: `SELECT COUNT(*) AS n FROM ${table}${condition.sql}`, params: condition.params };
}

export const WRITE = {
  insert({ table, row }) {
    const columns = Object.keys(TABLES[table]);
    return { sql: `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, params: columns.map((column) => encode(table, column, row[column])) };
  },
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
