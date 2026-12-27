// A second set of tables, called next_<table>. A backup is put together and checked there while nothing that people use
// is touched. In the end the two sets change places: that only moves names, so it takes the same moment for a large AEON
// as for a small one. What was there before is called last_<table> from then on, and is cleared away bit by bit.
//
// ops for commit(), besides those in schema.mjs:
//      { op: 'begin' }                 the second set, empty. Nothing may be left over from another one
//      { op: 'exchange' }              it takes the place of the first. The settings of the second set join the present ones
//      { op: 'shorten', table, most }  so many rows go, in no order
//      { op: 'drop', kind, name }      a table or an index goes
//      { op: 'name', name }            an index that came with the second set gets the name it has in the first
// leftovers()                          the last three, for all that is left of a second set: [{ owner: the table, ...op }]
import { DATA_DDL, SAVED, TABLES } from './schema.mjs';

const NEXT = 'next_';
const LAST = 'last_';
const SETTINGS = 'settings';
const CREATE = /^CREATE (TABLE|INDEX|UNIQUE INDEX|TRIGGER) IF NOT EXISTS (\w+)(?:(?: BEFORE UPDATE)? ON (\w+))?/;

const parts = DATA_DDL.flatMap((sql) => {
  const [, kind, name, table = name] = CREATE.exec(sql) ?? [];
  return kind && SAVED.includes(table) ? [{ sql, kind, name, table }] : [];
});
const ofKind = (wanted) => parts.filter(({ kind }) => kind.endsWith(wanted));

const asNext = ({ sql, name, table }) => sql.replace(` EXISTS ${name}`, ` EXISTS ${NEXT}${name}`).replace(` ON ${table}(`, ` ON ${NEXT}${table}(`);
const changePlaces = ({ name }) => [`ALTER TABLE ${name} RENAME TO ${LAST}${name}`, `ALTER TABLE ${NEXT}${name} RENAME TO ${name}`];

// Each op as the statements it takes, one after the other.
export const TWINS = {
  begin: () => [...ofKind('TABLE'), ...ofKind('INDEX')].map(asNext),
  exchange: () => [
    ...ofKind('TABLE').filter(({ name }) => name !== SETTINGS).flatMap(changePlaces),
    // A trigger goes along with its table, and its name has to be free.
    ...ofKind('TRIGGER').flatMap(({ name, sql }) => [`DROP TRIGGER IF EXISTS ${name}`, sql]),
    `INSERT INTO ${SETTINGS} (key, value) SELECT key, value FROM ${NEXT}${SETTINGS} ORDER BY rowid`,
  ],
  shorten: ({ table, most }) => [`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} LIMIT ${Number(most)})`],
  drop: ({ kind, name }) => [`DROP ${kind} IF EXISTS ${name}`],
  name: ({ name }) => [...ofKind('INDEX').filter((part) => part.name === name).map(({ sql }) => sql), `DROP INDEX IF EXISTS ${NEXT}${name}`],
};

// SQLite keeps the name of the old index when renaming its table. Look at both names.
export function leftIn(prefix) {
  const start = prefix.length + 1;
  return {
    sql: `SELECT type, substr(name, ${start}) AS name, substr(tbl_name, ${start}) AS owner
      FROM sqlite_master WHERE type IN ('table', 'index') AND sql IS NOT NULL
      AND (name GLOB ? OR name GLOB ? OR tbl_name GLOB ? OR tbl_name GLOB ?)`,
    params: [NEXT, LAST, NEXT, LAST].map((part) => prefix + part + '*'),
  };
}

// Without its indexes a table is shortened in no time. A name is free only once the table that had it is gone.
export function clearing(rows) {
  const [present, gone] = [true, false].map((wanted) => rows.filter(({ owner }) => Object.hasOwn(TABLES, owner) === wanted));
  return [
    ...['index', 'table'].flatMap((type) => gone.filter((row) => row.type === type).map(({ name, owner }) => ({ op: 'drop', kind: type.toUpperCase(), name, owner }))),
    ...present.map(({ name, owner }) => ({ op: 'name', name: name.slice(NEXT.length), owner })),
  ];
}

// The second set of a store, read under the names of the first.
export function nextOf(store) {
  const failures = new WeakSet();
  const reading = (name) => async (table, ...rest) => {
    try {
      return await store[name](NEXT + table, ...rest);
    } catch (error) {
      failures.add(error);
      throw error;
    }
  };
  return {
    ...Object.fromEntries(['get', 'list', 'count', 'countBy'].map((name) => [name, reading(name)])),
    // Whether the storage was to blame for an error, and not what was read.
    failed: (error) => failures.has(error),
    add: (table, row) => ({ op: 'insert', table: NEXT + table, row }),
    keep: (table, row) => ({ op: 'keep', table: NEXT + table, row }),
    change: (table, where, patch) => ({ op: 'update', table: NEXT + table, where, patch, expect: 1 }),
  };
}
