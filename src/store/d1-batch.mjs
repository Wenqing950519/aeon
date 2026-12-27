// D1 binds up to 100 values per statement. Pack consecutive writes to the same
// table in insertion order. Never split the transaction into multiple batches.
import { columnsOf } from './schema.mjs';
import { WRITE, countRows, insertRows, keepRows } from './sql.mjs';
import { TWINS } from './twins.mjs';

// Rows of these commands go together into one statement.
const TOGETHER = { insert: insertRows, keep: keepRows };

const PARAMETERS = 100;
const MAX_CHECKS = 20;

function predicate(operation, expected) {
  const { sql, params } = countRows(operation.table, operation.where);
  return { sql: `(${sql}) <> ?`, params: [...params, expected] };
}

function guard(checks) {
  return {
    sql: 'INSERT INTO commit_guards (held) SELECT 0 WHERE ' + checks.map((check) => check.sql).join(' OR '),
    params: checks.flatMap((check) => check.params),
  };
}

// Consecutive read assertions see the same state. Group by SQL shape, but keep
// each required count independent: one surplus must never hide a missing row.
function guards(reads, statements) {
  for (const group of Map.groupBy(reads, (query) => query.sql).values()) {
    const size = Math.min(MAX_CHECKS, Math.floor(PARAMETERS / group[0].params.length));
    if (size < 1) throw new Error('D1 assertion exceeds parameter limit');
    for (let i = 0; i < group.length; i += size) statements.push(guard(group.slice(i, i + size)));
  }
}

export function compileBatch(operations) {
  const statements = [];
  let i = 0;
  while (i < operations.length) {
    const operation = operations[i];
    const { op, table } = operation;
    if (op === 'require') {
      const reads = [];
      while (operations[i]?.op === 'require') {
        reads.push(predicate(operations[i], operations[i].count));
        i++;
      }
      guards(reads, statements);
    } else if (TOGETHER[op]) {
      const rows = [];
      const capacity = Math.floor(PARAMETERS / Object.keys(columnsOf(table)).length);
      if (capacity < 1) throw new Error('D1 insert exceeds parameter limit');
      while (rows.length < capacity && operations[i]?.op === op && operations[i].table === table) {
        rows.push(operations[i].row);
        i++;
      }
      statements.push(TOGETHER[op](table, rows));
    } else if (TWINS[op]) {
      statements.push(...TWINS[op](operation).map((sql) => ({ sql, params: [] })));
      i++;
    } else {
      // Updates with an expected row count must be checked at their exact position.
      if (operation.expect !== undefined) statements.push(guard([predicate(operation, operation.expect)]));
      statements.push(WRITE[op](operation));
      i++;
    }
  }
  return statements;
}
