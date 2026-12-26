// node:sqlite driver for the interface described in schema.mjs. The only Node-specific part of src/.
import { DatabaseSync } from 'node:sqlite';
import { ADDED, ConflictError, DDL, TABLES } from './schema.mjs';
import { WRITE, countRows, decodeRow, selectRows } from './sql.mjs';

export function openSqliteStore(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL');
  // Columns first: an index below may need one that an older file does not have yet.
  for (const [table, column] of ADDED) {
    const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all(table);
    if (columns.length && !columns.some(({ name }) => name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${TABLES[table][column]}`);
  }
  for (const statement of DDL) db.exec(statement);

  const cache = new Map();
  const prepare = (sql) => {
    if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
    return cache.get(sql);
  };
  const all = ({ sql, params }) => prepare(sql).all(...params);
  const count = (table, where) => all(countRows(table, where))[0].n;

  function apply(operation) {
    if (operation.op === 'require') {
      if (count(operation.table, operation.where) !== operation.count) throw new ConflictError(`${operation.table} no longer matches what this command read`);
      return;
    }
    const { sql, params } = WRITE[operation.op](operation);
    const { changes } = prepare(sql).run(...params);
    if (operation.expect !== undefined && changes !== operation.expect) throw new ConflictError(`${operation.table} changed underneath this command`);
  }

  return {
    async get(table, where) {
      return decodeRow(table, all(selectRows(table, { where, limit: 1 }))[0]);
    },
    async list(table, options) {
      return all(selectRows(table, options)).map((row) => decodeRow(table, row));
    },
    async count(table, where) {
      return count(table, where);
    },
    async commit(operations) {
      db.exec('BEGIN IMMEDIATE');
      try {
        operations.forEach(apply);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        if (/UNIQUE constraint failed/.test(error.message)) throw new ConflictError(error.message, { cause: error });
        throw error;
      }
    },
    close() {
      db.close();
    },
  };
}
