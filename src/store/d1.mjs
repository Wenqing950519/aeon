// Cloudflare D1 driver for the interface described in schema.mjs.
//
// D1 has no interactive transactions. One batch() is one transaction: its statements run in order and
// a failing one undoes them all. An UPDATE that matches nothing does not fail, though, so every
// expectation becomes a predicate that breaks a CHECK when it does not hold. That row is
// never kept: the statement inserts nothing when all is well and undoes the batch when it is not.
import { compileBatch } from './d1-batch.mjs';
import { ConflictError, DoubleError, StorageError } from './schema.mjs';
import { countRows, countsBy, decodeRow, readCounts, selectRows } from './sql.mjs';
import { directory } from './spaces.mjs';
import { clearing } from './twins.mjs';

function explained(error) {
  if (/UNIQUE constraint failed/.test(error.message)) return new DoubleError(error.message, { cause: error });
  if (/CHECK constraint failed: commit_guard/.test(error.message)) return new ConflictError(error.message, { cause: error });
  // A row takes at most 2,000,000 bytes there.
  return /SQLITE_TOOBIG|string or blob too big/.test(error.message) ? new StorageError('too_long', error) : error;
}

export function openD1Store(db) {
  const prepare = ({ sql, params }) => db.prepare(sql).bind(...params);
  const all = async (query) => (await prepare(query).all()).results;
  const batch = async (queries) => {
    try {
      await db.batch(queries.map(prepare));
    } catch (error) {
      throw explained(error);
    }
  };
  return directory(all, batch, (scope) => records(db, batch, scope));
}

function records(db, batch, scope) {
  const prepare = ({ sql, params }) => db.prepare(scope.sql(sql)).bind(...params);
  const all = async (query) => (await prepare(query).all()).results;

  return {
    async get(table, where) {
      const [row] = await all(selectRows(table, { where, limit: 1 }));
      return decodeRow(table, row);
    },
    async list(table, options) {
      return (await all(selectRows(table, options))).map((row) => decodeRow(table, row));
    },
    async count(table, where) {
      const [{ n }] = await all(countRows(table, where));
      return n;
    },
    async countBy(table, column, where, options) {
      return readCounts(await all(countsBy(table, column, where, options)), options);
    },
    async readAll(queries) {
      const answers = await db.batch(queries.map(({ table, ...options }) => prepare(selectRows(table, options))));
      return answers.map(({ results }, index) => results.map((row) => decodeRow(queries[index].table, row)));
    },
    async commit(operations) {
      const queries = compileBatch(operations).map(({ sql, params }) => ({ sql: scope.sql(sql), params }));
      await batch([...scope.before, ...queries]);
    },
    leftovers: async () => clearing(await all(scope.left)),
    // Nothing to let go of: the binding belongs to the platform.
    close() {},
  };
}
