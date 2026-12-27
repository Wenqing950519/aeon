import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openD1Store } from '../src/store/d1.mjs';
import { ConflictError } from '../src/store/schema.mjs';
import { migrationStatements } from './engine.mjs';
import { openBase } from './helpers.mjs';

const insert = (id) => ({ op: 'insert', table: 'settings', row: { key: `k${id}`, value: { id } } });
const check = (id, count = 1) => ({ op: 'require', table: 'settings', where: { key: `k${id}`, value: { id } }, count });
const series = (build) => Array.from({ length: 144 }, (_, i) => build(i));

// What matters here of the online database, on this computer: a batch is one transaction, and a statement takes at most
// 100 values. The real one gets the same tests from test:cloud, which takes much longer.
function likeOnline(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const statement of migrationStatements()) db.exec(statement);
  const run = ({ sql, params }) => {
    if (params.length > 100) throw new Error('too many SQL variables');
    return { results: db.prepare(sql).all(...params) };
  };
  return {
    prepare: (sql) => ({ bind: (...params) => ({ sql, params, all: async () => run({ sql, params }) }) }),
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const answers = statements.map(run);
        db.exec('COMMIT');
        return answers;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

test('one D1 transaction compacts 144 inserts and assertions but retains each separate condition', async () => {
  const batches = [];
  const store = openD1Store({
    prepare: (sql) => ({ bind: (...params) => ({ sql, params }) }),
    batch: (statements) => batches.push(statements),
  });
  await store.commit([...series(insert), ...series(check)]);
  assert.equal(batches.length, 1);
  const statements = batches[0];
  assert.ok(statements.length < 16, `${statements.length} statements for a 144-person batch`);
  assert.ok(statements.every((s) => s.params.length <= 100));
  const writes = statements.filter(({ sql }) => sql.startsWith('INSERT INTO settings'));
  const predicates = statements.filter(({ sql }) => sql.startsWith('INSERT INTO commit_guards'));
  assert.equal(writes.length, 3);
  assert.equal(writes.flatMap((s) => s.params).length, 144 * 2);
  assert.equal(predicates.flatMap((s) => s.params).length, 144 * 3);
});

for (const [place, open] of [['here', (t) => openBase(t).store], ['online', (t) => openD1Store(likeOnline(t))]]) {
  test(`${place}: late mismatches and duplicate rows roll back all writes across batch boundaries`, async (t) => {
    const store = open(t);
    const insertions = series(insert);
    await assert.rejects(store.commit([...insertions, ...series(check), check(140, 2), check(141, 0)]), ConflictError);
    assert.equal(await store.count('settings'), 0);
    await assert.rejects(store.commit([...insertions, insert(12)]), ConflictError);
    assert.equal(await store.count('settings'), 0);
    const before = check(0, 0);
    const remove = { op: 'delete', table: 'settings', where: { key: 'k0' } };
    const update = { op: 'update', table: 'settings', where: { key: 'k1' }, patch: { value: 'updated' }, expect: 1 };
    await store.commit([before, ...insertions, ...series(check), update, remove, before, insert(0)]);
    const rows = await store.list('settings', { where: { key: { in: series((id) => `k${id}`) } } });
    assert.equal(rows.length, 144);
    assert.equal(rows[0].value, 'updated');
    assert.deepEqual(rows.at(-1), { key: 'k0', value: { id: 0 } });
    await assert.rejects(store.commit([remove, { ...update, expect: 0 }]), ConflictError);
    assert.equal(await store.count('settings'), 144);
  });
}
