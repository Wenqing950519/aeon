// Only the directory can create tables. A space handle sees ordinary record operations,
// and each write checks that the space is still open in the very same transaction.
import { READING_BACKFILL } from './reading-migration.mjs';
import { DATA_DDL, RESEARCH_DDL } from './schema.mjs';
import { leftIn } from './twins.mjs';

function prefixFor(id) {
  if (id === 'legacy') return '';
  if (typeof id !== 'string' || !/^(?:s[a-z2-7]{10}|daily)$/.test(id)) throw new Error('invalid space id');
  return id + '_';
}

// The SQL produced by sql.mjs, d1-batch.mjs, schema.mjs and twins.mjs. Match only
// object positions, skipping string literals, ON CONFLICT and the json_each function.
const OBJECT = /'(?:''|[^'])*'|\b(ALTER TABLE|RENAME TO|IF (?:NOT )?EXISTS|ON|FROM|INTO|^UPDATE) (\w+)/g;
const UNSCOPED = new Set(['commit_guards', 'CONFLICT', 'json_each', 'sqlite_master']);
function qualified(prefix) {
  if (!prefix) return (sql) => sql;
  return (sql) => sql.replace(OBJECT, (whole, keyword, name) => {
    if (!keyword || UNSCOPED.has(name)) return whole;
    return keyword + ' ' + prefix + name;
  });
}

// Existing spaces have independent table names. The numbered migration covers
// the original tables, while every existing space needs the same change.
export function upgradeResearch(id) {
  return [...RESEARCH_DDL, ...READING_BACKFILL].map(qualified(prefixFor(id)));
}

const guard = (failure, ...params) => ({ sql: 'INSERT INTO commit_guards (held) SELECT 0 WHERE ' + failure, params });

function scope(id, prefix) {
  return {
    sql: qualified(prefix),
    before: id ? [guard('NOT EXISTS (SELECT 1 FROM spaces WHERE id = ? AND archived = 0)', id)] : [],
    left: leftIn(prefix),
  };
}

function add({ id, name, archived, created_at }) {
  return { sql: 'INSERT INTO spaces (id, name, archived, created_at) VALUES (?, ?, ?, ?)', params: [id, name, Number(archived), created_at] };
}

export function createSpaceStatements(space, legacy) {
  const { id } = space;
  const prefix = prefixFor(id);
  if (!prefix || (id === 'daily' ? legacy?.id !== 'legacy' : legacy !== undefined)) throw new Error('invalid space initialization');
  const sqlFor = qualified(prefix);
  return [
    ...(legacy ? [guard('EXISTS (SELECT 1 FROM spaces)')] : []),
    add(space),
    ...(legacy ? [add(legacy)] : []),
    ...DATA_DDL.filter((sql) => sql.startsWith('CREATE ')).map((sql) => ({ sql: sqlFor(sql), params: [] })),
  ];
}

// One indexed equality check per space. Bound the number of UNION terms and D1
// parameters per request. Only the matching space id ever leaves the database.
async function owner(all, column, digest) {
  if (column !== 'hash' && column !== 'code_hash') throw new Error('unknown key column');
  const children = await all({ sql: "SELECT id FROM spaces WHERE id <> 'legacy'", params: [] });
  const sources = [{ id: 'root', prefix: '' }, ...children.map(({ id }) => ({ id, prefix: prefixFor(id) }))];
  const size = 40;
  for (let offset = 0; offset < sources.length; offset += size) {
    const group = sources.slice(offset, offset + size);
    const parts = group.map(({ prefix }) => `SELECT ? AS owner FROM ${prefix}keys WHERE ${column} = ?`);
    const result = await all({ sql: parts.join(' UNION ALL ') + ' LIMIT 1', params: group.flatMap(({ id }) => [id, digest]) });
    if (result.length) return result[0].owner;
  }
  return null;
}

export function directory(all, batch, records) {
  return {
    ...records(scope(null, '')),
    async spaces() {
      const rows = await all({ sql: 'SELECT id, name, archived, created_at FROM spaces ORDER BY rowid', params: [] });
      return rows.map((row) => ({ ...row, archived: row.archived === 1 }));
    },
    async createSpace(space, legacy) {
      await batch(createSpaceStatements(space, legacy));
    },
    async editSpace(id, { name, archived }, expected) {
      prefixFor(id);
      await batch([
        expected
          ? guard('NOT EXISTS (SELECT 1 FROM spaces WHERE id = ? AND name = ? AND archived = ?)', id, expected.name, Number(expected.archived))
          : guard('NOT EXISTS (SELECT 1 FROM spaces WHERE id = ?)', id),
        { sql: 'UPDATE spaces SET name = ?, archived = ? WHERE id = ?', params: [name, Number(archived), id] },
      ]);
    },
    inSpace: (id) => records(scope(id, prefixFor(id))),
    spaceFor: (column, digest) => owner(all, column, digest),
  };
}
