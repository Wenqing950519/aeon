import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { splitStatements } from '../scripts/split-spaces.mjs';
import { migrationStatements } from './engine.mjs';

test('production cutover publishes both entries together and never overwrites previously migrated data', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const statement of migrationStatements()) db.exec(statement);
  db.exec("INSERT INTO settings VALUES ('options', '{}')");
  const sql = splitStatements();
  for (const statement of sql.slice(0, -1)) db.exec(statement);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM spaces').get().n, 0);
  db.exec(sql.at(-1));
  assert.deepEqual(db.prepare('SELECT id FROM spaces ORDER BY rowid').all().map((r) => r.id), ['daily', 'legacy']);
  assert.deepEqual(db.prepare('SELECT name FROM spaces ORDER BY rowid').all().map((r) => r.name), ['創世紀', '紀元一 · 港口貿易']);
  assert.equal(db.prepare('SELECT count(*) AS n FROM daily_settings').get().n, 0);
  db.exec("INSERT INTO daily_settings VALUES ('options', '{\"name\":\"home\"}')");
  assert.throws(() => db.exec(sql.join(';\n')), /commit_guard/);
  assert.equal(db.prepare('SELECT value FROM settings').get().value, '{}');
  assert.equal(JSON.parse(db.prepare('SELECT value FROM daily_settings').get().value).name, 'home');
});
