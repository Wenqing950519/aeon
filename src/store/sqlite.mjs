// node:sqlite driver for the interface described in schema.mjs. The only Node-specific part of src/.
import { DatabaseSync, backup } from 'node:sqlite';
import { READING_BACKFILL } from './reading-migration.mjs';
import { ADDED, ConflictError, DDL, DoubleError, FILL, SHAPE, StorageError, typeOf } from './schema.mjs';
import { WRITE, countRows, countsBy, decodeRow, readCounts, selectRows, takeRows } from './sql.mjs';
import { directory, upgradeResearch } from './spaces.mjs';
import { TWINS, clearing } from './twins.mjs';

// What SQLite says when it is not about the data but about the place it is in. The last eight bits name the kind.
const REASONS = { 5: 'in_use', 6: 'in_use', 8: 'no_access', 10: 'no_access', 11: 'damaged', 13: 'full', 14: 'no_access', 26: 'damaged' };

const explained = (error) => (REASONS[error.errcode & 0xff] ? new StorageError(REASONS[error.errcode & 0xff], error) : error);

function explaining(work) {
  try {
    return work();
  } catch (error) {
    throw explained(error);
  }
}

const isEmpty = (db) => db.prepare('SELECT COUNT(*) AS n FROM sqlite_master').get().n === 0;

function prepareFile(db, beforeUpdate) {
  // FULL: a power cut right after an answer was confirmed does not take it back. It costs less than a millisecond.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL');
  // Better to hear now than at the first change that nothing can be written here. Nothing stays of this.
  db.exec('BEGIN IMMEDIATE; PRAGMA user_version = 0; ROLLBACK');
  if (db.prepare('PRAGMA user_version').get().user_version === SHAPE) return;
  if (beforeUpdate && !isEmpty(db)) beforeUpdate((file) => db.prepare('VACUUM INTO ?').run(file));
  // An older file is brought up to date as a whole or not at all.
  db.exec('BEGIN IMMEDIATE');
  // Columns first: an index below may need one that an older file does not have yet.
  for (const [table, column] of ADDED) {
    const columns = db.prepare('SELECT name FROM pragma_table_xinfo(?)').all(table);
    if (!columns.length || columns.some(({ name }) => name === column)) continue;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${typeOf(table, column)}`);
    if (FILL[`${table}.${column}`]) db.exec(FILL[`${table}.${column}`]);
  }
  for (const statement of DDL) db.exec(statement);
  for (const statement of READING_BACKFILL) db.exec(statement);
  const children = db.prepare("SELECT id FROM spaces WHERE id <> 'legacy'").all();
  for (const { id } of children) {
    for (const statement of upgradeResearch(id)) db.exec(statement);
  }
  db.exec(`PRAGMA user_version = ${SHAPE}`);
  db.exec('COMMIT');
}

// beforeUpdate: called with a function that writes a complete copy to a file, before a file of another version is changed.
export function openSqliteStore(path, { beforeUpdate } = {}) {
  const db = explaining(() => new DatabaseSync(path));
  try {
    prepareFile(db, beforeUpdate);
  } catch (error) {
    db.close(); // Otherwise nobody could move the file out of the way.
    throw explained(error);
  }

  const cache = new Map();
  const prepare = (sql) => {
    if (!cache.has(sql)) cache.set(sql, db.prepare(sql));
    return cache.get(sql);
  };
  const all = ({ sql, params }) => explaining(() => prepare(sql).all(...params));
  const batch = (queries) => inOneStep(() => {
    for (const { sql, params } of queries) db.prepare(sql).run(...params);
  });

  function inOneStep(work) {
    try {
      db.exec('BEGIN IMMEDIATE');
      work();
      db.exec('COMMIT');
    } catch (error) {
      // On a full disk SQLite takes everything back by itself.
      if (db.isTransaction) db.exec('ROLLBACK');
      if (/UNIQUE constraint failed/.test(error.message)) throw new DoubleError(error.message, { cause: error });
      if (/CHECK constraint failed: commit_guard/.test(error.message)) throw new ConflictError(error.message, { cause: error });
      throw explained(error);
    }
  }

  return directory(all, batch, (scope) => records(db, prepare, inOneStep, scope));
}

function records(db, cached, inOneStep, scope) {
  const prepare = (sql) => cached(scope.sql(sql));
  const all = ({ sql, params }) => explaining(() => prepare(sql).all(...params));
  const count = (table, where) => all(countRows(table, where))[0].n;

  function apply(operation) {
    if (operation.op === 'require') {
      if (count(operation.table, operation.where) !== operation.count) throw new ConflictError(`${operation.table} no longer matches what this command read`);
      return;
    }
    if (TWINS[operation.op]) {
      for (const sql of TWINS[operation.op](operation)) db.exec(scope.sql(sql));
      return;
    }
    const { sql, params } = WRITE[operation.op](operation);
    const { changes } = prepare(sql).run(...params);
    if (operation.expect !== undefined && changes !== operation.expect) throw new ConflictError(`${operation.table} changed underneath this command`);
  }

  const store = {
    async get(table, where) {
      return decodeRow(table, all(selectRows(table, { where, limit: 1 }))[0]);
    },
    async list(table, options) {
      return all(selectRows(table, options)).map((row) => decodeRow(table, row));
    },
    async count(table, where) {
      return count(table, where);
    },
    async countBy(table, column, where, options) {
      return readCounts(all(countsBy(table, column, where, options)), options);
    },
    // Nothing else of this program runs in between; the transaction keeps other programs out.
    async readAll(queries) {
      db.exec('BEGIN');
      try {
        return queries.map(({ table, ...options }) => all(selectRows(table, options)).map((row) => decodeRow(table, row)));
      } finally {
        db.exec('COMMIT');
      }
    },
    async commit(operations) {
      inOneStep(() => {
        for (const { sql, params } of scope.before) cached(sql).run(...params);
        operations.forEach(apply);
      });
    },
    leftovers: async () => clearing(all(scope.left)),
    close() {},
  };
  if (scope.before.length) return store;
  return {
    ...store,
    // Only this driver: a complete copy in one file, made while everything goes on.
    copyTo: (file) => backup(db, file),
    // Like commit(), after the rows of such a file took the place of the present ones. rows: [{ table, where }]
    async commitFrom(file, rows, operations) {
      db.prepare('ATTACH DATABASE ? AS copy').run(file);
      try {
        inOneStep(() => {
          for (const { sql, params } of rows.flatMap(takeRows)) db.prepare(sql).run(...params);
          operations.forEach(apply);
        });
      } finally {
        db.exec('DETACH DATABASE copy');
      }
    },
    // Whether every page of the file can be read. About a second for 350 MB.
    isSound: () => db.prepare('PRAGMA quick_check(1)').get().quick_check === 'ok',
    // The latest writes wait in a file beside the main one. This moves them, so that the main file alone holds everything.
    // Says whether it does now: what another program is still reading has to stay where it is.
    settle() {
      const { busy, log, checkpointed } = db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
      return !busy && log === checkpointed;
    },
    close() {
      db.close();
    },
  };
}
