// Cloudflare D1 driver for the interface described in schema.mjs.
//
// D1 has no interactive transactions. One batch() is one transaction: its statements run in order and
// a failing one undoes them all. An UPDATE that matches nothing does not fail, though, so every
// expectation becomes a statement of its own that breaks a CHECK when it does not hold. That row is
// never kept: the statement inserts nothing when all is well and undoes the batch when it is not.
import { ConflictError } from './schema.mjs';
import { WRITE, countRows, decodeRow, selectRows } from './sql.mjs';

const CONFLICT = /UNIQUE constraint failed|CHECK constraint failed: commit_guard/;

function guard({ table, where }, expected) {
  const { sql, params } = countRows(table, where);
  return { sql: `INSERT INTO commit_guards (held) SELECT 0 WHERE (${sql}) <> ?`, params: [...params, expected] };
}

function compile(operation) {
  if (operation.op === 'require') return [guard(operation, operation.count)];
  const write = WRITE[operation.op](operation);
  return operation.expect === undefined ? [write] : [guard(operation, operation.expect), write];
}

export function openD1Store(db) {
  const prepare = ({ sql, params }) => db.prepare(sql).bind(...params);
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
    async commit(operations) {
      try {
        await db.batch(operations.flatMap(compile).map(prepare));
      } catch (error) {
        if (CONFLICT.test(error.message)) throw new ConflictError(error.message, { cause: error });
        throw error;
      }
    },
    // Nothing to let go of: the binding belongs to the platform.
    close() {},
  };
}
