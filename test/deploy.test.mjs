// What the public address relies on besides the program itself: the database files, the headers of
// static files, and a deploy script that does nothing by accident.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { withPublicHeaders } from '../src/http/respond.mjs';
import { DDL } from '../src/store/schema.mjs';
import { migrationStatements } from './engine.mjs';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

function structure(statements) {
  const db = new DatabaseSync(':memory:');
  for (const statement of statements) db.exec(statement);
  const rows = db.prepare("SELECT name, sql FROM sqlite_schema WHERE name <> 'commit_guards' AND sql IS NOT NULL ORDER BY name").all();
  db.close();
  return rows.map(({ name, sql }) => [name, sql]);
}

test('migrations/ builds the same tables as src/store/schema.mjs', () => {
  assert.deepEqual(structure(migrationStatements()), structure(DDL));
});

test('files on the public address carry the same headers as every other answer', () => {
  const [path, ...lines] = read('public/_headers').split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
  const sent = Object.fromEntries(lines.map((line) => line.trim().split(/: (.*)/)));
  assert.equal(path, '/*');
  assert.deepEqual(sent, Object.fromEntries(withPublicHeaders(new Response(null), '/').headers));
});

test('the deploy script asks first, and its preview shows no secret', () => {
  const run = (...args) => spawnSync(process.execPath, ['scripts/deploy.mjs', ...args], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  const refused = run();
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--yes/);
  const preview = run('--dry-run');
  assert.equal(preview.status, 0, preview.stderr);
  const steps = ['Always Use HTTPS', 'd1 create aeon', 'd1 migrations apply aeon --remote', 'secret put AEON_SESSION_KEY', 'secret put AEON_SETUP_CODE', 'wrangler deploy', '完成第一次設定'];
  const places = steps.map((step) => preview.stdout.indexOf(step));
  assert.ok(places.every((place, index) => place > (places[index - 1] ?? -1)), preview.stdout);
  assert.doesNotMatch(preview.stdout, /[A-Za-z0-9_-]{32,}/);
  const guide = read('docs/deploy.md');
  const order = ['把 Always Use HTTPS 打開', 'node scripts/deploy.mjs --yes', '輸入設定碼'].map((text) => guide.indexOf(text));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2], 'https comes before going live, and that before the password');
});
