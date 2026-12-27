// What the public address relies on besides the program itself: the database files, the headers of
// static files, and a deploy script that does nothing by accident.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { upgradeSpaces } from '../scripts/upgrade-spaces.mjs';
import { withPublicHeaders } from '../src/http/respond.mjs';
import { CATCH_UP, DDL, FILL } from '../src/store/schema.mjs';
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

test('migrations/ fills a new column the way the local copy does, right after adding it', () => {
  const statements = migrationStatements().map((statement) => statement.trim());
  for (const [column, fill] of Object.entries(FILL)) {
    const [table, name] = column.split('.');
    const added = statements.findIndex((statement) => statement.startsWith(`ALTER TABLE ${table} ADD COLUMN ${name} `));
    assert.ok(added >= 0 && statements.indexOf(fill) > added, column);
  }
});

test('what an earlier program wrote on the new tables is made up for, and what was decided since stays', () => {
  const db = new DatabaseSync(':memory:');
  for (const statement of migrationStatements()) db.exec(statement);
  const fill = (table, row) => {
    const missing = db.prepare('SELECT name FROM pragma_table_info(?) WHERE "notnull" = 1').all(table).map(({ name }) => [name, 0]);
    const entries = Object.entries({ ...Object.fromEntries(missing), ...row });
    db.prepare(`INSERT INTO ${table} (${entries.map(([name]) => name).join(', ')}) VALUES (${entries.map(() => '?').join(', ')})`).run(...entries.map(([, value]) => value));
  };
  fill('residents', { id: 'res_a', head_version: 'mem_3' });
  fill('memory_versions', { id: 'mem_3', resident_id: 'res_a', seq: 3, items: '[]' });
  const report = (number) => JSON.stringify({ report: { summary: '整理好了。', content: '', memory_items: [{ text: '退潮才搬貨。' }] }, packet: { you: { memory: { number } } } });
  const handedIn = { kind: 'assignment', status: 'done', resident_id: 'res_a' };
  fill('tasks', { ...handedIn, id: 'tsk_unseen', result: report(3) });
  fill('tasks', { ...handedIn, id: 'tsk_dropped', result: report(3), review: 'dropped', outcome: '{"text":"已經看過。"}' });
  fill('tasks', { ...handedIn, id: 'tsk_old_memory', result: report(2) });
  fill('worlds', { id: 'wld_a', round: 2, progress: '{"rounds":[[1,2,2,0,0]],"alone":{}}' });
  const entry = (seq, round, kind, data) => fill('events', { world_id: 'wld_a', seq, round, kind, data: JSON.stringify(data) });
  entry(1, 1, 'round_opened', { awake: ['s01', 's02'] });
  entry(2, 1, 'decision', { action: { kind: 'buy' } });
  entry(3, 1, 'decision', { action: { kind: 'buy' } });
  entry(4, 2, 'round_opened', { awake: ['s01', 's02'] });
  entry(5, 2, 'decision', { action: { kind: 'pass' } });
  const read = () => ({
    tasks: db.prepare('SELECT id, review, outcome FROM tasks ORDER BY rowid').all().map((row) => Object.values(row)),
    rounds: JSON.parse(db.prepare('SELECT progress FROM worlds').get().progress).rounds.sort(),
  });
  const wanted = {
    tasks: [['tsk_unseen', 'pending', '{"text":"整理好了。"}'], ['tsk_dropped', 'dropped', '{"text":"已經看過。"}'], ['tsk_old_memory', null, '{"text":"整理好了。"}']],
    rounds: [[1, 2, 2, 0, 0], [2, 2, 0, 1, 0]],
  };
  // The deploy script hands all of it over as one text, each time it runs.
  for (let time = 0; time < 2; time += 1) {
    db.exec(CATCH_UP.join(';\n'));
    assert.deepEqual(read(), wanted);
  }
  db.close();
});

test('files on the public address carry the same headers as every other answer', () => {
  const [path, ...lines] = read('public/_headers').split(/\r?\n/).filter((line) => line && !line.startsWith('#'));
  const sent = Object.fromEntries(lines.map((line) => line.trim().split(/: (.*)/)));
  assert.equal(path, '/*');
  assert.deepEqual(sent, Object.fromEntries(withPublicHeaders(new Response(null), '/').headers));
});

test('deployment visits archived spaces and picks up spaces and original books created during switchover', () => {
  const db = new DatabaseSync(':memory:');
  const execute = (sql) => {
    if (sql.startsWith('SELECT')) return [{ success: true, results: db.prepare(sql).all() }];
    db.exec(sql);
    return [{ success: true }];
  };
  db.exec('CREATE TABLE spaces (id TEXT, archived INTEGER)');
  function create(id, archived = 0) {
    const prefix = id === 'legacy' ? '' : id + '_';
    db.prepare('INSERT INTO spaces VALUES (?, ?)').run(id, archived);
    db.exec(`CREATE TABLE ${prefix}settings (key TEXT, value TEXT);
      CREATE TABLE ${prefix}life_actions (id, resident_id, action_id, result, decision, committed_at)`);
    db.prepare(`INSERT INTO ${prefix}settings VALUES ('library:book:book_abcdefghij', ?)`).run(JSON.stringify({ id: 'book_abcdefghij', title: id }));
  }
  create('legacy');
  create('daily', 1);
  upgradeSpaces(execute);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM daily_library_books').get().n, 1);
  create('s234567abcd');
  upgradeSpaces(execute, { includeOriginal: true });
  for (const name of ['library_books', 'daily_library_books', 's234567abcd_library_books']) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get().n, 1);
  }
  assert.throws(() => upgradeSpaces(() => [{ success: false }]));
  assert.throws(() => upgradeSpaces(() => [{ success: true, results: [{ id: 'bad_name' }] }]), /invalid space id/);
  db.close();
});

test('the deploy script asks first, and its read-only preview shows no secret', () => {
  const run = (...args) => spawnSync(process.execPath, ['--permission', '--allow-fs-read=*', 'scripts/deploy.mjs', ...args],
    { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  const refused = run();
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--yes/);
  assert.doesNotMatch(refused.stderr, /ERR_ACCESS_DENIED/);
  const preview = run('--dry-run');
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /封存.*紀元/);
  const steps = ['Always Use HTTPS', 'wrangler deployments status', 'd1 create aeon', 'd1 migrations apply aeon --remote',
    'd1 execute aeon --remote', 'secret put AEON_SESSION_KEY', 'secret put AEON_SETUP_CODE', 'wrangler deploy\n',
    'd1 execute aeon --remote', '完成第一次設定'];
  let cursor = 0;
  for (const step of steps) {
    const place = preview.stdout.indexOf(step, cursor);
    assert.ok(place >= cursor, preview.stdout);
    cursor = place + step.length;
  }
  assert.doesNotMatch(preview.stdout, /[A-Za-z0-9_-]{32,}/);
  const guide = read('docs/deploy.md');
  const order = ['把 Always Use HTTPS 打開', 'node scripts/deploy.mjs --yes', '輸入設定碼'].map((text) => guide.indexOf(text));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2], 'https comes before going live, and that before the password');
});
