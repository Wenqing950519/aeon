import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ConflictError, DoubleError, SAVED, TABLES } from '../src/store/schema.mjs';
import { upgradeResearch } from '../src/store/spaces.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { nextOf } from '../src/store/twins.mjs';
import { migrationFiles, openStore } from './engine.mjs';

const record = (id, name) => ({ id, name, archived: false, created_at: '2026-12-27T00:00:00Z' });
const daily = record('daily', '日常');
const legacy = record('legacy', '原資料');
const other = record('s234567abcd', '新紀元');
const setting = (value) => ({ op: 'put', table: 'settings', row: { key: 'events', value } });
const read = async (store) => (await store.get('settings', { key: 'events' }))?.value;
const open = (context) => {
  const root = openStore();
  context.after(() => root.close());
  return root;
};

const added = ['library_books', 'library_pages', 'library_marks', 'works', 'corpora', 'corpus_pages',
  'resident_beliefs', 'entity_impressions', 'social_relations', 'experiments'];

test('each space and its staged restore have independent reading, learning and experiment tables', async (context) => {
  const root = open(context);
  await root.createSpace(daily, legacy);
  await root.createSpace(other);
  for (const name of added) assert.ok(SAVED.includes(name), name);
  const child = root.inSpace(other.id);
  const row = { id: 'exp', value: { stage: 2 }, created_at: daily.created_at };
  await child.commit([{ op: 'begin' }]);
  const staging = nextOf(child);
  for (const name of added) assert.equal(await staging.count(name), 0);
  await child.commit([staging.add('experiments', row), { op: 'exchange' }]);
  assert.deepEqual(await child.get('experiments', { id: row.id }), row);
  for (const store of [root, root.inSpace('daily')]) {
    assert.ok((await store.readAll(added.map((table) => ({ table })))).every((rows) => !rows.length));
  }
});

function earlierReading(db, prefix, title) {
  const put = db.prepare(`INSERT INTO ${prefix}settings (key, value) VALUES (?, ?)`);
  const book = { id: 'book_abcdefghij', title, source: '', description: '', pages: 2, kind: 'reading', builtin: false };
  const at = daily.created_at;
  put.run('library:book:' + book.id, JSON.stringify(book));
  put.run('library:archive:book_bcdefghijk', JSON.stringify({ ...book, id: 'book_bcdefghijk', archived_at: at }));
  put.run('library:page:' + book.id + ':1', JSON.stringify('甲📖' + title));
  put.run('library:page:' + book.id + ':2', JSON.stringify('乙'));
  put.run('library:mark:' + book.id + ':reader', JSON.stringify({ book_id: book.id, resident_id: 'reader', page: 1, at }));
  // An unverified activity cannot be promoted by placing its id in a notebook.
  const works = ['new', 'older', 'reported'].map((id) => ({ id, action_id: id, title, text: id, date: at, session: null }));
  put.run('notebook:reader', JSON.stringify({ resident_id: 'reader', works, recent: [] }));
  const record = db.prepare(`INSERT INTO ${prefix}life_actions
    (id, resident_id, action_id, seq, generation, author, decision, prepared_at, attempts, last_attempt_at, result, committed_at, receipt, published)
    VALUES (?, 'reader', ?, ?, 1, 'author', ?, ?, 1, ?, ?, ?, '{}', 0)`);
  for (const [seq, action] of ['note', 'compute'].entries()) {
    const decision = { kind: 'discover', origin: { exploration: 'session' }, tool: { action, title, program: 'stats', data: [1, 2] } };
    const work = { id: action, action_id: action, session: 'session', date: at, title, text: 'first' };
    const extra = seq ? { summary: 'stats', output: { sum: 3 } } : { work };
    const discovery = { action, work_id: action, status: 'ok', ...extra };
    record.run(action, action, seq + 1, JSON.stringify(decision), at, at, JSON.stringify({ outcome: 'ok', verification: 'discovery', discovery }), at);
  }
  const decision = JSON.stringify({ kind: 'discover', tool: { action: 'compute', title, program: 'mean', data: [1, 0, 0] } });
  for (const [i, verification] of ['discovery', 'reported'].entries()) {
    const discovery = { action: 'compute', work_id: verification, status: 'ok', summary: 'mean', output: 1 / 3 };
    record.run(verification, verification, i + 3, decision, at, at, JSON.stringify({ outcome: 'ok', verification, discovery }), at);
  }
}

test('opening a pre-research database recovers old pages and works in their original spaces, including archives', async (context) => {
  const folder = mkdtempSync(join(tmpdir(), 'aeon-reading-'));
  const file = join(folder, 'upgrade.sqlite');
  const db = new DatabaseSync(file);
  for (const { name, statements } of migrationFiles()) {
    if (name >= '0007') break;
    for (const sql of statements) db.exec(sql);
  }
  for (const space of [legacy, daily, other]) {
    db.prepare('INSERT INTO spaces VALUES (?, ?, ?, ?)').run(space.id, space.name, Number(space === other), space.created_at);
    const prefix = space === legacy ? '' : space.id + '_';
    if (prefix) for (const table of ['settings', 'life_actions']) {
      const { sql } = db.prepare('SELECT sql FROM sqlite_schema WHERE name = ?').get(table);
      db.exec(sql.replace('TABLE ' + table, 'TABLE ' + prefix + table));
    }
    earlierReading(db, prefix, space.name);
  }
  db.close();
  const root = openSqliteStore(file);
  context.after(() => {
    root.close();
    rmSync(folder, { recursive: true, maxRetries: 5 });
  });
  for (const { id, name } of [legacy, daily, other]) {
    const space = root.inSpace(id);
    assert.equal((await space.get('library_books', { id: 'book_abcdefghij' })).value.title, name);
    const archived = await space.get('library_books', { id: 'book_bcdefghijk' });
    assert.equal(archived.archived_at, daily.created_at);
    assert.equal(archived.value.archived_at, undefined);
    assert.equal((await space.get('library_pages', { id: 'book_abcdefghij:1' })).text, '甲📖' + name);
    assert.equal((await space.get('library_marks', { id: 'book_abcdefghij:reader' })).page, 1);
    assert.equal(await space.count('settings'), 6);
    const works = await space.list('works', { order: '-rowid' });
    assert.deepEqual(works.map((row) => row.id), ['new', 'older', 'discovery', 'compute', 'note']);
    assert.equal(works[2].value.computation.output, 1 / 3);
    assert.deepEqual(works[3].value, { id: 'compute', action_id: 'compute', session: 'session', title: name, text: 'stats', date: daily.created_at,
      computation: { program: 'stats', data: [1, 2], output: { sum: 3 } } });
    assert.equal(works[4].value.text, 'first');
  }
});

test('the numbered upgrade and deployed space upgrade preserve newer decisions on retry', () => {
  const db = new DatabaseSync(':memory:');
  const files = migrationFiles();
  for (const file of files.filter(({ name }) => name < '0007')) for (const sql of file.statements) db.exec(sql);
  const { statements } = files.find(({ name }) => name === '0007_research.sql');
  assert.deepEqual(statements.map((sql) => sql.replaceAll('\r', '')), upgradeResearch('legacy'));
  assert.throws(() => upgradeResearch('legacy;'), /invalid space id/);
  earlierReading(db, '', legacy.name);
  for (const sql of statements) db.exec(sql);
  db.exec("UPDATE library_books SET archived_at = '2026-12-28' WHERE archived_at IS NULL");
  db.exec("UPDATE library_marks SET page = 2, at = '2026-12-28'");
  db.exec("UPDATE settings SET value = json_set(value, '$.title', 'old') WHERE key GLOB 'library:book:*'");
  for (const sql of upgradeResearch('legacy')) db.exec(sql);
  assert.equal(db.prepare('SELECT count(*) AS n FROM works').get().n, 5);
  const { value } = db.prepare("SELECT value FROM works WHERE id = 'discovery'").get();
  assert.equal(value, JSON.stringify(JSON.parse(value)));
  const book = db.prepare('SELECT value, archived_at FROM library_books WHERE id = ?').get('book_abcdefghij');
  assert.equal(book.archived_at, '2026-12-28');
  assert.equal(JSON.parse(book.value).title, legacy.name);
  assert.equal(db.prepare('SELECT page FROM library_marks').get().page, 2);
  db.close();
});

test('a pre-directory database upgrades in place, with all new objects durable and fully scoped', async (context) => {
  const folder = mkdtempSync(join(tmpdir(), 'aeon-spaces-'));
  const file = join(folder, 'before.sqlite');
  context.after(() => rmSync(folder, { recursive: true, maxRetries: 5 }));
  const old = new DatabaseSync(file);
  for (const { name, statements } of migrationFiles()) {
    if (name >= '0006') break;
    for (const sql of statements) old.exec(sql);
  }
  old.exec(`INSERT INTO settings VALUES ('events', '"original"')`);
  old.close();
  const first = openSqliteStore(file);
  await first.createSpace(daily, legacy);
  await first.inSpace('daily').commit([setting('new')]);
  first.close();

  const db = new DatabaseSync(file, { readOnly: true });
  const schema = db.prepare("SELECT name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT IN ('spaces', 'commit_guards') ORDER BY name").all();
  db.close();
  const scoped = ({ name }) => name.startsWith('daily_');
  assert.deepEqual(schema.filter(scoped).map(({ sql }) => sql.replaceAll('daily_', '')), schema.filter((row) => !scoped(row)).map(({ sql }) => sql));
  const again = openSqliteStore(file);
  try {
    assert.deepEqual(await again.spaces(), [daily, legacy]);
    assert.equal(await read(again), 'original');
    assert.equal(await read(again.inSpace('daily')), 'new');
  } finally {
    again.close();
  }
});

test('the directory starts empty and initializes only once, keeping existing records as legacy', async (context) => {
  const root = open(context);
  assert.deepEqual(await root.spaces(), []);
  assert.ok(!SAVED.includes('spaces'));
  await root.commit([setting('original')]);
  await assert.rejects(root.createSpace(legacy));
  await assert.rejects(root.createSpace(record('s234567abcd;', 'bad')));
  await assert.rejects(root.createSpace(daily, { ...legacy, name: daily.name }), DoubleError);
  assert.deepEqual(await root.spaces(), []);
  await root.createSpace(daily, legacy);
  await assert.rejects(root.createSpace(daily, legacy), ConflictError);
  assert.deepEqual(await root.spaces(), [daily, legacy]);
  const today = root.inSpace('daily');
  assert.equal(await read(today), undefined);
  assert.equal(await read(root.inSpace('legacy')), 'original');
  assert.equal(today.copyTo, undefined);
  assert.equal(today.commitFrom, undefined);
  assert.throws(() => root.inSpace('daily_'));
  today.close();
  assert.equal(await read(root), 'original');
});

test('archive and write serialize, including for existing handles and restore commands', async (context) => {
  const root = open(context);
  await root.createSpace(daily, legacy);
  await root.createSpace(other);
  const child = root.inSpace(other.id);
  await child.commit([setting(1)]);
  await assert.rejects(root.editSpace(other.id, { name: legacy.name, archived: true }), DoubleError);
  await assert.rejects(root.editSpace('sabcdefg234', { name: 'unknown', archived: true }), ConflictError);
  await root.editSpace(other.id, { name: '封存', archived: true });
  await assert.rejects(root.editSpace(other.id, other, other), ConflictError);
  await assert.rejects(root.editSpace(other.id, other, { ...other, archived: true }), ConflictError);
  await assert.rejects(root.editSpace(other.id, other, { ...other, name: '封存' }), ConflictError);
  await assert.rejects(child.commit([setting(2)]), ConflictError);
  await assert.rejects(child.commit([{ op: 'begin' }]), ConflictError);
  assert.equal(await read(child), 1);
  assert.deepEqual(await child.leftovers(), []);
  await root.editSpace(other.id, other, { name: '封存', archived: true });
  await child.commit([setting(3)]);
  assert.equal(await read(child), 3);
  await root.editSpace('legacy', { name: legacy.name, archived: true });
  await assert.rejects(root.inSpace('legacy').commit([setting('old')]), ConflictError);
  await root.commit([setting('auth')]);
  assert.equal(await read(root), 'auth');
});

const credential = (suffix) => ({
  op: 'insert', table: 'keys',
  row: {
    id: 'same', label: 'test', hint: '', scope: 'life', client_hint: '', created_at: '', expires_at: '',
    rate_count: 0, rate_minute: 0, hash: 'hash-' + suffix, code_hash: 'code-' + suffix,
  },
});

test('lookup checks the original and each independent key table without returning their rows', async (context) => {
  const root = open(context);
  await root.commit([credential('one')]);
  assert.equal(await root.spaceFor('hash', 'hash-one'), 'root');
  await root.createSpace(other);
  const child = root.inSpace(other.id);
  await child.commit([credential('two')]);
  assert.equal(await root.spaceFor('hash', 'hash-two'), other.id);
  assert.equal(await root.spaceFor('code_hash', 'code-two'), other.id);
  assert.equal(await root.spaceFor('code_hash', 'code-one'), 'root');
  assert.equal(await root.spaceFor('hash', 'missing'), null);
  await assert.rejects(root.spaceFor('id', 'same'));
  await child.commit([{ op: 'delete', table: 'keys' }]);
  assert.equal(await root.spaceFor('hash', 'hash-two'), null);
  await assert.rejects(root.createSpace(daily, legacy), ConflictError);
});

const event = (kind) => ({ seq: 1, round: 1, kind, world_id: 'w', at: '', prev_hash: '', hash: '' });

test('staged restores and cleanup use only the chosen tables, indexes, triggers and guards', async (context) => {
  const root = open(context);
  await root.createSpace(daily, legacy);
  await root.createSpace(other);
  const a = root.inSpace('daily');
  const b = root.inSpace(other.id);
  const tables = Object.keys(TABLES).map((table) => ({ table }));
  assert.ok((await a.readAll(tables)).every((rows) => !rows.length));
  for (const store of [root, a, b]) {
    await store.commit([{ op: 'insert', table: 'events', row: event('original') }]);
    await store.commit([{ op: 'begin' }]);
  }
  const staged = nextOf(a);
  await a.commit([staged.add('events', event('restored')), staged.add('settings', setting('restored').row)]);
  const untouched = await b.leftovers();
  assert.ok(untouched.length > 10);
  await a.commit([{ op: 'exchange' }]);
  assert.equal(await read(a), 'restored');
  assert.equal(await read(b), undefined);
  const left = await a.leftovers();
  await a.commit([{ op: 'shorten', table: 'last_events', most: 1 }, ...left]);
  assert.deepEqual(await a.leftovers(), []);
  assert.deepEqual(await b.leftovers(), untouched);
  assert.equal((await root.leftovers()).length, untouched.length);
  assert.equal((await b.get('events')).kind, 'original');
  assert.equal((await a.get('events')).kind, 'restored');
  const where = { kind: 'original' };
  await assert.rejects(a.commit([setting('wrong'), { op: 'require', table: 'events', where, count: 1 }]), ConflictError);
  assert.equal(await read(a), 'restored');
  await assert.rejects(a.commit([{ op: 'insert', table: 'events', row: event('duplicate') }]), DoubleError);
  await assert.rejects(a.commit([{ op: 'update', table: 'events', patch: { kind: 'changed' } }]), /events is append only/);
  assert.deepEqual(await a.countBy('events', 'kind'), new Map([['restored', 1]]));
  const many = { in: Array(50).fill('restored') };
  const recent = await a.list('events', { where: { kind: many }, columns: ['kind'], per: 'world_id', limit: 1 });
  assert.deepEqual(recent, [{ kind: 'restored' }]);
});
