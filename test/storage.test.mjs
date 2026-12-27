// What happens when AEON is kept from its data: no room left on the disk, a file nobody may write, another program that
// holds it, a clock that is set back. A person hears what is wrong and what helps, and nothing is written halfway.
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createAeon } from '../src/core/aeon.mjs';
import { brokenEvent } from '../src/core/record.mjs';
import { createResident } from '../src/core/residents.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { openCopies } from '../scripts/copies.mjs';
import { openLocalAeon, openOrRescue } from '../scripts/local.mjs';
import { openBase, runningWorld } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

const newFolder = () => mkdtempSync(path.join(tmpdir(), 'aeon-storage-'));
const remove = (folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5 });

// The folder a person would have, for everything in scripts/ that opens it by itself.
function folderFor(context) {
  const folder = newFolder();
  const before = process.env.AEON_DATA;
  process.env.AEON_DATA = folder;
  context.after(() => {
    process.env.AEON_DATA = before ?? '';
    remove(folder);
  });
  return { folder, file: path.join(folder, 'aeon.sqlite') };
}

// change: what the database really gets to do instead of a statement.
function instead(context, change) {
  const { exec } = DatabaseSync.prototype;
  context.mock.method(DatabaseSync.prototype, 'exec', function run(sql) {
    return exec.call(this, change(sql));
  });
}

// An AEON whose database may not grow any further while the disk is full.
function onDisk(context) {
  const disk = { isFull: false };
  instead(context, (sql) => (sql === 'BEGIN IMMEDIATE' ? `PRAGMA max_page_count = ${disk.isFull ? 1 : 1_000_000}; ${sql}` : sql));
  const folder = newFolder();
  const base = openBase(context, openSqliteStore(path.join(folder, 'aeon.sqlite')));
  context.after(() => remove(folder)); // Once openBase() has closed it.
  return { base, disk };
}

test('on a full disk a change is refused in plain words, and the next one works once there is room', async (context) => {
  const { base, disk } = onDisk(context);
  await base.must('POST', '/api/residents', { name: '先來的人' });
  context.mock.method(console, 'error', () => {});
  disk.isFull = true;
  const persona = '這一段字很長，存不下。'.repeat(150);
  const refused = await base.admin('POST', '/api/residents', { name: '存不下的人', persona });
  assert.equal(refused.status, 507);
  assert.match(refused.body.error.message, /磁碟滿了.*沒有做成.*清出空間/);
  const { residents } = await base.must('GET', '/api/residents');
  assert.deepEqual(residents.map(({ name }) => name), ['先來的人'], 'reading goes on');

  disk.isFull = false;
  await base.must('POST', '/api/residents', { name: '後來的人', persona });
  const log = await base.store.list('events', { where: { world_id: '_aeon' }, order: 'seq' });
  assert.equal(await brokenEvent(log), null);
  assert.deepEqual(log.filter(({ kind }) => kind === 'resident_created').length, 2);
});

test('an AI that hands in its work on a full disk is told to stop and say so', async (context) => {
  const { base, disk } = onDisk(context);
  await base.must('POST', '/api/tasks', { title: '寫一份報告', brief: '寫一句話。' });
  const key = await base.key({ type: 'assignment' });
  const { body: { task } } = await base.agent(key, 'next');
  context.mock.method(console, 'error', () => {});
  disk.isFull = true;
  const report = { task_id: task.id, report: { summary: '寫好了', content: '內容。'.repeat(20_000) } };
  const answer = await base.agent(key, 'report', report);
  assert.deepEqual([answer.status, answer.body.error.code], [507, 'disk_full']);
  assert.match(answer.body.next_steps, /tell the person/);
  disk.isFull = false;
  assert.equal((await base.agent(key, 'report', report)).status, 200);
});

test('a file nobody may write is noticed when AEON starts, not at the first change', async (context) => {
  const { file } = folderFor(context);
  const base = openLocalAeon();
  await createResident(base.ctx, { name: '某人' });
  base.close();
  chmodSync(file, 0o444);
  context.after(() => existsSync(file) && chmodSync(file, 0o666));
  const said = [];
  assert.equal(await openOrRescue({ say: (text) => said.push(text), ask: async () => 'y' }), null);
  assert.match(said.join(''), /不能寫入.*唯讀/s);
  assert.doesNotMatch(said.join(''), /損壞|備份/);
  chmodSync(file, 0o666);
  const again = openLocalAeon();
  assert.equal(await again.ctx.store.count('residents'), 1);
  again.close();
});

test('data that another program keeps to itself is not called damaged', async (context) => {
  const { file } = folderFor(context);
  openLocalAeon().close();
  const other = new DatabaseSync(file);
  other.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
  instead(context, (sql) => sql.replace('busy_timeout = 5000', 'busy_timeout = 50'));
  const said = [];
  assert.equal(await openOrRescue({ say: (text) => said.push(text), ask: async () => 'y' }), null);
  assert.match(said.join(''), /另一個程式/);
  other.close();
});

test('a folder that cannot be made is named', async (context) => {
  const { folder } = folderFor(context);
  const blocked = path.join(folder, 'a file');
  writeFileSync(blocked, 'something');
  process.env.AEON_DATA = path.join(blocked, 'data');
  const said = [];
  assert.equal(await openOrRescue({ say: (text) => said.push(text), ask: null }), null);
  assert.match(said.join(''), /不能寫入.*a file/s);
});

// Somebody who copies only the main file gets what is in it, and nothing of the file beside it.
function namesInMainFile({ folder, file }) {
  const alone = path.join(folder, 'alone.sqlite');
  copyFileSync(file, alone);
  const db = new DatabaseSync(alone);
  const names = db.prepare("SELECT name FROM sqlite_master WHERE name = 'residents'").get() ? db.prepare('SELECT name FROM residents ORDER BY rowid').all().map(({ name }) => name) : [];
  db.close();
  rmSync(alone);
  return names;
}

test('a moment after a write the main file alone holds it', async (context) => {
  const place = folderFor(context);
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const base = openLocalAeon();
  await createResident(base.ctx, { name: '某人' });
  assert.deepEqual(namesInMainFile(place), []);
  context.mock.timers.tick(2_000);
  assert.deepEqual(namesInMainFile(place), ['某人']);
  base.close();
});

test('what was written right before AEON was ended without warning is in the main file as soon as it starts again', async (context) => {
  const place = folderFor(context);
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const ended = openLocalAeon();
  await createResident(ended.ctx, { name: '最後一位' });
  // The two files the way they are at this moment are what would be left.
  const left = ['', '-wal'].map((beside) => [readFileSync(place.file + beside), place.file + beside]);
  ended.close();
  for (const [bytes, file] of left) writeFileSync(file, bytes);
  assert.deepEqual(namesInMainFile(place), []);

  const again = openLocalAeon();
  assert.deepEqual(namesInMainFile(place), ['最後一位']);
  again.close();
});

test('another program that is reading only puts it off until it is done', async (context) => {
  const place = folderFor(context);
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const base = openLocalAeon();
  const reader = new DatabaseSync(place.file);
  reader.exec('BEGIN');
  assert.equal(reader.prepare('SELECT COUNT(*) AS n FROM residents').get().n, 0);
  await createResident(base.ctx, { name: '某人' });
  context.mock.timers.tick(10_000);
  assert.deepEqual(namesInMainFile(place), [], 'what it reads stays as it is');
  reader.close();
  context.mock.timers.tick(2_000);
  assert.deepEqual(namesInMainFile(place), ['某人'], 'without another write');
  base.close();
});

test('writes that cannot be moved to the main file on a full disk wait beside it, and AEON goes on', async (context) => {
  const place = folderFor(context);
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const base = openLocalAeon();
  const { prepare } = DatabaseSync.prototype;
  const disk = context.mock.method(DatabaseSync.prototype, 'prepare', function run(sql) {
    if (sql.includes('wal_checkpoint')) throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
    return prepare.call(this, sql);
  });
  const { mock } = context.mock.method(console, 'error', () => {});
  await createResident(base.ctx, { name: '某人' });
  context.mock.timers.tick(2_000);
  assert.equal(mock.callCount(), 1);
  disk.mock.restore();
  context.mock.timers.tick(60_000);
  assert.deepEqual(namesInMainFile(place), ['某人']);
  base.close();
});

test('a copy that does not fit leaves nothing behind that takes up the room', async (context) => {
  const { folder, file } = folderFor(context);
  const copies = openCopies(path.join(folder, 'backups'));
  const store = openSqliteStore(file);
  await createResident(createAeon({ store }), { name: '某人' });
  store.close();
  const full = Object.assign(new Error('database or disk is full'), { errcode: 13 });
  const half = (target) => {
    writeFileSync(target, 'half of it');
    throw full;
  };
  assert.throws(() => copies.beforeUpdate(half), { code: 'disk_full' });
  await assert.rejects(copies.lend({ copyTo: async (target) => half(target) }), { code: 'disk_full' });
  assert.deepEqual(readdirSync(path.join(folder, 'backups')), []);
});

const HOUR = 3_600_000;

test('a clock that was ahead does not keep the daily copies from being made', async (context) => {
  const { folder, file } = folderFor(context);
  const clock = { now: Date.parse('2027-06-01T00:00:00.000Z') };
  const copies = openCopies(path.join(folder, 'backups'), () => clock.now);
  const store = openSqliteStore(file);
  const ctx = createAeon({ store, copies, now: () => clock.now });
  const copyIfDue = async () => {
    await createResident(ctx, { name: `居民 ${clock.now}` });
    return await copies.isDue(store) && copies.make(store, 'daily');
  };
  for (let day = 0; day < 9; day += 1, clock.now += 24 * HOUR) assert.ok(await copyIfDue());

  clock.now = Date.parse('2026-12-27T00:00:00.000Z');
  const name = await copyIfDue();
  assert.match(name, /^aeon-2026-12-27/);
  assert.equal(copies.list()[0].name, name, 'the one from the day it is now is the latest');
  assert.equal(copies.list().length, 7);
  clock.now += HOUR;
  assert.equal(await copyIfDue(), false, 'once a day, as before');
  store.close();
});

test('a clock that is set back leaves a record that can be checked and restored', async (context) => {
  const base = openBase(context);
  const { id: world, residents: [resident] } = await runningWorld(base, 3, { template: 'harbor' });
  const setBack = () => base.clock.minutes(-700);
  const [turns, life] = [await base.key({ type: 'world', world_id: world }), await base.key({ type: 'life' })];
  await base.must('POST', '/api/life', { residents: [resident], enabled: true, grant: 5 });
  await base.must('POST', `/api/worlds/${world}/demo-round`, {});
  setBack();
  const { body: { task } } = await base.agent(turns, 'next');
  setBack();
  assert.equal((await base.agent(turns, 'act', { task_id: task.id, action: { kind: 'buy', quantity: 1 }, lesson: undefined })).status, 200);
  assert.equal((await base.agent(turns, 'lesson', { task_id: task.id, text: '先看價錢再決定。' })).status, 200);
  const visitor = connection(base, life, 'visitor');
  const prepared = await successful(visitor.prepare(await successful(visitor.next()), 'first', 'roster'));
  setBack();
  await successful(visitor.commit(prepared, { open_question: '什麼時候有人？' }));
  const { lessons: [lesson] } = await base.must('GET', '/api/lessons?status=pending');
  await base.must('POST', `/api/lessons/${lesson.id}/review`, { decision: 'approve' });
  setBack();
  await base.must('POST', `/api/worlds/${world}/demo-round`, {});

  const backup = await base.must('GET', '/api/aeon/export');
  const times = backup.tables.events.filter(({ world_id: id }) => id === '_aeon').map(({ at }) => at);
  assert.notDeepEqual(times, times.toSorted(), 'the record tells what the clock said');
  const other = openBase(context);
  await other.must('POST', '/api/aeon/import', { backup });
  const again = await other.must('GET', '/api/aeon/export');
  assert.deepEqual(again.tables.events.filter(({ kind }) => kind !== 'backup_imported'), backup.tables.events);
});
