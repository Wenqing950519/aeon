// The copies an AEON on somebody's own computer keeps, and what taking the data back from one leaves behind.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openCopies } from '../scripts/copies.mjs';
import { openLocalAeon, openOrRescue } from '../scripts/local.mjs';
import { createAeon } from '../src/core/aeon.mjs';
import { exportAeon, importAeon } from '../src/core/backup.mjs';
import { keepDailyCopy, listCopies, makeCopy, restoreCopy } from '../src/core/copies.mjs';
import { createKey } from '../src/core/invite.mjs';
import { revokeKey } from '../src/core/keys.mjs';
import { brokenEvent } from '../src/core/record.mjs';
import { createResident, updateResident } from '../src/core/residents.mjs';
import { tryCopy, tryFile } from '../src/core/trial.mjs';
import { createWorld, startWorld } from '../src/core/worlds.mjs';
import { createHandler } from '../src/http/handler.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { ORIGIN } from './helpers.mjs';

const HOUR = 3_600_000;
const reasons = (ctx) => listCopies(ctx).copies.map(({ reason }) => reason);
const names = async (ctx) => (await ctx.store.list('residents')).map(({ name }) => name);

function begin(context) {
  const folder = mkdtempSync(path.join(tmpdir(), 'aeon-copies-'));
  const clock = { now: Date.parse('2026-12-27T01:00:00Z') };
  const opened = [];
  const open = () => {
    const copies = openCopies(path.join(folder, 'backups'), () => clock.now);
    const store = openSqliteStore(path.join(folder, 'aeon.sqlite'), { beforeUpdate: copies.beforeUpdate });
    opened.push(store);
    return createAeon({ store, now: () => clock.now, copies });
  };
  context.after(() => {
    for (const store of opened) try { store.close(); } catch { /* closed by the test */ }
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  return { folder, clock, open, files: () => readdirSync(path.join(folder, 'backups')), add: (ctx, name) => createResident(ctx, { name, persona: '測試用的居民。' }) };
}

test('one copy on every day something changed, and the oldest make room', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await keepDailyCopy(ctx);
  assert.deepEqual(reasons(ctx), [], 'there is nothing to keep yet');
  for (let day = 1; day <= 9; day += 1) {
    await it.add(ctx, `第${day}天`);
    await keepDailyCopy(ctx);
    it.clock.now += HOUR;
    await it.add(ctx, `第${day}天晚一點`);
    await keepDailyCopy(ctx);
    it.clock.now += 23 * HOUR;
  }
  const { copies, automatic } = listCopies(ctx);
  assert.equal(automatic, true);
  assert.deepEqual(copies.map(({ residents }) => residents), [17, 15, 13, 11, 9, 7, 5]);
  assert.ok(copies.every(({ size, made_at: at, reason }) => size > 4096 && at.endsWith('T01:00:00.000Z') && reason === 'daily'));
  const before = it.files();
  for (let day = 0; day < 3; day += 1) {
    await keepDailyCopy(ctx);
    it.clock.now += 24 * HOUR;
  }
  assert.equal(it.files().filter((file) => !before.includes(file)).length, 1, 'the last change is kept once, however many days pass without another');
});

test('copies are in the order they were made, however quick somebody is and whatever the clock says', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  const kept = () => listCopies(ctx).copies.map(({ residents }) => residents);
  const saveOneMore = async (time) => {
    await it.add(ctx, '又一位');
    it.clock.now += time;
    const { copies: [latest] } = await makeCopy(ctx);
    assert.equal(latest.residents, await ctx.store.count('residents'), 'the first one is what was just saved');
    assert.equal(latest.made_at, new Date(Math.floor(it.clock.now / 1000) * 1000).toISOString());
  };
  for (let number = 0; number < 6; number += 1) await saveOneMore(100);
  assert.deepEqual(kept(), [6, 5, 4, 3, 2], 'all in the same second');
  await saveOneMore(-2 * HOUR);
  await saveOneMore(1000);
  assert.deepEqual(kept(), [8, 7, 6, 5, 4], 'the clock was set back');
  it.clock.now += 3 * HOUR;
  assert.deepEqual(kept(), [8, 7, 6, 5, 4]);
  await saveOneMore(0);
  assert.deepEqual(kept(), [9, 8, 7, 6, 5], 'and is past that hour again');
});

test('a copy from before copies had numbers comes after the ones that have one', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '以前的人');
  await makeCopy(ctx);
  const folder = path.join(it.folder, 'backups');
  const [name] = it.files();
  const earlier = name.replace(/-\d+\.sqlite$/, '.sqlite');
  assert.notEqual(earlier, name);
  renameSync(path.join(folder, name), path.join(folder, earlier));
  await it.add(ctx, '後來的人');
  await makeCopy(ctx);
  assert.deepEqual(listCopies(ctx).copies.map((copy) => [copy.residents, copy.name === earlier]), [[2, false], [1, true]]);
  await restoreCopy(ctx, earlier);
  assert.deepEqual(await names(ctx), ['以前的人']);
});

test('taking the data back replaces everything but the keys, in one step that can be taken back too', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  const { resident: { id } } = await it.add(ctx, '原本的人');
  const { world_id: world } = await createWorld(ctx, { name: '港口', template: 'harbor', residents: [id], seed: 1 });
  await startWorld(ctx, world);
  await makeCopy(ctx);
  const [{ name: wanted }] = listCopies(ctx).copies;

  it.clock.now += HOUR;
  const { resident: later } = await it.add(ctx, '後來的人');
  await updateResident(ctx, id, { name: '改過的名字' });
  const stays = await createKey(ctx, { label: '全部任務', scope: { type: 'all' } });
  const closes = await createKey(ctx, { label: '只給後來的人', scope: { type: 'resident', resident_id: later.id } });

  await restoreCopy(ctx, wanted);
  assert.deepEqual(await names(ctx), ['原本的人']);
  const keys = new Map((await ctx.store.list('keys')).map((key) => [key.id, Boolean(key.revoked_at)]));
  assert.deepEqual([keys.get(stays.key.id), keys.get(closes.key.id)], [false, true], 'a key for somebody who is gone opens nothing');
  const log = await ctx.store.list('events', { where: { world_id: '_aeon' }, order: 'seq' });
  assert.deepEqual([await brokenEvent(log), log.at(-1).kind, log.at(-1).data.keys_closed], [null, 'copy_restored', 1]);
  assert.deepEqual(reasons(ctx), ['before-replace', 'by-hand']);

  it.clock.now += HOUR;
  await restoreCopy(ctx, listCopies(ctx).copies[0].name);
  assert.deepEqual(await names(ctx), ['改過的名字', '後來的人'], 'the wrong choice is undone the same way');
  assert.deepEqual(it.files().filter((file) => !file.endsWith('.sqlite')), []);
});

test('a copy AEON keeps itself is put back however large it is', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '原本的人');
  const handle = createHandler({ ctx, isAdmin: () => true, limits: { largest: 1, whole: 1, part: 1, rows: 1 } });
  const post = async (route, body) => {
    const response = await handle(new Request(`${ORIGIN}/api${route}`, { method: 'POST', headers: { origin: ORIGIN, 'x-aeon': '1' }, body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json() };
  };
  const { body: { copies: [{ name, size }] } } = await post('/aeon/copies', {});
  await it.add(ctx, '後來的人');
  assert.ok(size > 1, 'more than a file may weigh here');
  assert.equal((await post('/aeon/copies/restore', { name })).status, 200);
  assert.deepEqual(await names(ctx), ['原本的人']);
});

// A file and a copy of the same moment, and one resident who came an hour later.
async function backedUp(context) {
  const it = begin(context);
  const ctx = it.open();
  const { resident: { id } } = await it.add(ctx, '原本的人');
  const { world_id: world } = await createWorld(ctx, { name: '港口', template: 'harbor', residents: [id], seed: 1 });
  await startWorld(ctx, world);
  await makeCopy(ctx);
  const [{ name: copy }] = listCopies(ctx).copies;
  const file = JSON.parse((await Array.fromAsync(exportAeon(ctx))).join(''));
  const { at: last } = (await ctx.store.list('events', { order: '-rowid', limit: 1 }))[0];
  const entries = await ctx.store.count('events');
  it.clock.now += HOUR;
  await it.add(ctx, '後來的人');
  const present = async () => ({ files: it.files(), names: await names(ctx), changes: await ctx.store.list('changes'), entries: await ctx.store.count('events') });
  return { it, ctx, copy, file, last, entries, present };
}

test('a trial puts a backup back for real in another place, says what is there and leaves the present alone', async (context) => {
  const { ctx, copy, file, last, entries, present } = await backedUp(context);
  const before = await present();
  const expected = { ok: true, contents: { residents: 1, worlds: 1, tasks: 1, events: entries }, last_at: last, newer: 1, closes: [], untouched: true };
  assert.deepEqual(await tryFile(ctx, file), expected);
  const { seen, ...found } = await tryCopy(ctx, copy);
  assert.deepEqual(found, expected);
  assert.equal(seen, (await ctx.store.list('events', { order: '-rowid', limit: 1 }))[0].hash);
  assert.deepEqual(await present(), before, 'and no file is left behind');
});

test('a trial names every connection that would end, and putting the copy back ends the same ones', async (context) => {
  const { it, ctx, copy, file } = await backedUp(context);
  const [later] = await ctx.store.list('residents', { where: { name: '後來的人' } });
  const connect = async (label, scope, days = 30) => (await createKey(ctx, { label, scope, days })).key.id;
  await connect('全部任務', { type: 'all' });
  const own = await connect('只給後來的人', { type: 'resident', resident_id: later.id });
  await connect('早就過期的', { type: 'resident', resident_id: later.id }, 1);
  await revokeKey(ctx, await connect('已經停用的', { type: 'resident', resident_id: later.id }));
  it.clock.now += 48 * HOUR;

  assert.deepEqual((await tryCopy(ctx, copy)).closes, [{ id: own, label: '只給後來的人' }]);
  assert.deepEqual((await tryFile(ctx, file)).closes.map(({ label }) => label), ['全部任務', '只給後來的人'], 'a file brings no connection back');
  await restoreCopy(ctx, copy);
  const works = (key) => !key.revoked_at && key.expires_at > new Date(it.clock.now).toISOString();
  assert.deepEqual((await ctx.store.list('keys')).filter(works).map(({ label }) => label), ['全部任務']);
});

test('whoever agreed to what a trial said is asked again when something happened since', async (context) => {
  const { it, ctx, copy, present } = await backedUp(context);
  const { seen, newer, closes } = await tryCopy(ctx, copy);
  assert.deepEqual([newer, closes], [1, []]);
  const { resident: { id } } = await it.add(ctx, '看確認視窗的時候加的人');
  await createKey(ctx, { label: '只給他的', scope: { type: 'resident', resident_id: id } });
  const before = await present();
  await assert.rejects(restoreCopy(ctx, copy, { seen }), { code: 'data_moved_on', status: 409 });
  assert.deepEqual(await present(), before, 'not even a copy was made');

  const again = await tryCopy(ctx, copy);
  assert.deepEqual([again.newer, again.closes.map(({ label }) => label)], [3, ['只給他的']]);
  // This time it happens while the copy of the present data is made.
  const { make } = ctx.copies;
  ctx.copies.make = async (...given) => {
    const name = await make(...given);
    await it.add(ctx, '最後一刻加的人');
    return name;
  };
  await assert.rejects(restoreCopy(ctx, copy, { seen: again.seen }), { code: 'data_moved_on' });
  assert.equal((await names(ctx)).at(-1), '最後一刻加的人');
  ctx.copies.make = make;
  await restoreCopy(ctx, copy, { seen: (await tryCopy(ctx, copy)).seen });
  assert.deepEqual(await names(ctx), ['原本的人']);
});

test('a connection that is made at the very moment the data goes back is closed as well when it opens nothing', async (context) => {
  const { ctx, copy } = await backedUp(context);
  const [{ id }] = await ctx.store.list('residents', { where: { name: '後來的人' } });
  const { commitFrom } = ctx.store;
  ctx.store.commitFrom = async (...given) => {
    ctx.store.commitFrom = commitFrom;
    await createKey(ctx, { label: '只給後來的人', scope: { type: 'resident', resident_id: id } });
    return commitFrom(...given);
  };
  await restoreCopy(ctx, copy);
  assert.deepEqual((await ctx.store.list('keys')).map(({ label, revoked_at: at }) => [label, Boolean(at)]), [['只給後來的人', true]]);
});

test('what a backup does not have is told by the order of the log, not by the time', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '原本的人');
  await makeCopy(ctx);
  const [{ name: first }] = listCopies(ctx).copies;
  await it.add(ctx, '同一毫秒的人');
  it.clock.now -= HOUR;
  await it.add(ctx, '時鐘調回去以後的人');
  assert.equal((await tryCopy(ctx, first)).newer, 2);

  it.clock.now += 2 * HOUR;
  await makeCopy(ctx);
  const [{ name: second }] = listCopies(ctx).copies;
  assert.equal((await tryCopy(ctx, second)).newer, 0);
  await restoreCopy(ctx, first);
  await it.add(ctx, '另一段歷史的人');
  assert.equal((await tryCopy(ctx, second)).newer, 2, 'the two share the first resident only: going back and the last resident are not in it');
  assert.equal((await tryCopy(ctx, first)).newer, 2);
});

test('a trial says why a backup is useless, and works while an AI goes on', async (context) => {
  const { it, ctx, copy, file, present } = await backedUp(context);
  const before = await present();
  const changed = structuredClone(file);
  changed.tables.residents[0].name = '別人';
  assert.deepEqual(await tryFile(ctx, changed), { ok: false, reason: '備份檔無法使用：檔案在匯出後被改過。', untouched: true });
  assert.deepEqual(await present(), before);

  const { tryOut } = ctx.copies;
  ctx.copies.tryOut = (work) => tryOut(async (place) => {
    await it.add(ctx, '途中加入的');
    return work(place);
  });
  const { ok, untouched } = await tryCopy(ctx, copy);
  assert.deepEqual([ok, untouched, await names(ctx)], [true, false, ['原本的人', '後來的人', '途中加入的']]);

  writeFileSync(path.join(it.folder, 'backups', copy), 'this is no database any more');
  const { ok: isUsable, reason } = await tryCopy(ctx, copy);
  assert.deepEqual([isUsable, reason.slice(0, 11)], [false, '這一份備份打不開，可能']);
  await assert.rejects(tryFile({ ...ctx, copies: null }, file), { code: 'no_copies' });
});

test('a copy that cannot be read is refused, and nothing changes', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '留著的人');
  await makeCopy(ctx);
  const [{ name }] = listCopies(ctx).copies;
  const file = path.join(it.folder, 'backups', name);
  const bytes = readFileSync(file);
  bytes.fill(0x7f, 8192, 40_960);
  writeFileSync(file, bytes);
  await assert.rejects(restoreCopy(ctx, name), { code: 'copy_damaged' });
  await assert.rejects(restoreCopy(ctx, '../aeon.sqlite'), { code: 'not_found' });
  assert.deepEqual(await names(ctx), ['留著的人']);

  it.clock.now += HOUR;
  await makeCopy(ctx);
  context.mock.method(console, 'error', () => {});
  writeFileSync(path.join(it.folder, 'backups', 'aeon-2026-12-26-090000+0800-daily.sqlite'), 'something else');
  assert.deepEqual(listCopies(it.open()).copies.map((copy) => copy.made_at), ['2026-12-27T02:00:00.000Z'], 'what cannot be read does not keep the others out of reach');
});

test('a copy that could not be made is reported once, and the next one is tried again', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '某人');
  context.mock.method(console, 'error', () => {});
  const { copyTo } = ctx.store;
  const alerts = async () => (await ctx.store.list('alerts')).map(({ rule, severity, count, summary }) => [rule, severity, count, summary.slice(0, 10)]);
  ctx.store.copyTo = async () => { throw Object.assign(new Error('database or disk is full'), { errcode: 13 }); };
  for (let attempt = 0; attempt < 3; attempt += 1) await keepDailyCopy(ctx);
  assert.deepEqual(await alerts(), [['copy_failed', 'warn', 3, '這台電腦的磁碟滿了，']]);
  ctx.store.copyTo = async (file) => { writeFileSync(file, 'not a database'); };
  await keepDailyCopy(ctx);
  assert.deepEqual((await alerts()).at(-1), ['data_damaged', 'critical', 1, '資料檔可能損壞了。請']);
  assert.deepEqual(it.files(), []);
  ctx.store.copyTo = copyTo;
  await keepDailyCopy(ctx);
  assert.deepEqual(reasons(ctx), ['daily']);
});

test('copies that are asked for at the same moment do not get in each other\'s way', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '海音');
  await Promise.all([makeCopy(ctx), makeCopy(ctx), makeCopy(ctx)]);
  const [copy, ...others] = listCopies(ctx).copies;
  assert.equal(others.length, 2);
  await it.add(ctx, '阿岑');
  await Promise.allSettled([restoreCopy(ctx, copy.name), restoreCopy(ctx, copy.name)]);
  assert.deepEqual(await names(ctx), ['海音']);
  assert.ok(it.files().every((name) => name.endsWith('.sqlite')), 'nothing unfinished is left');
});

test('only what a program that is gone had begun is cleared away', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '海音');
  await makeCopy(ctx);
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  const [earlier, left, other] = ['by-hand.unfinished', `daily.${gone}-1.unfinished`, `daily.${process.ppid}-1.unfinished`];
  for (const name of [earlier, left, other]) writeFileSync(path.join(it.folder, 'backups', name), 'half');
  it.clock.now += HOUR;
  await makeCopy(ctx);
  assert.deepEqual(it.files().filter((name) => !name.endsWith('.sqlite')), [other]);
});

test('an old copy that somebody has open does not keep the next one from being made', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '海音');
  await makeCopy(ctx);
  const open = new DatabaseSync(path.join(it.folder, 'backups', it.files()[0]));
  open.prepare('SELECT COUNT(*) FROM residents').get();
  for (let hour = 0; hour < 5; hour += 1) {
    it.clock.now += HOUR;
    await makeCopy(ctx);
  }
  open.close();
  assert.ok(listCopies(ctx).copies.length >= 5);
  it.clock.now += HOUR;
  await makeCopy(ctx);
  assert.equal(it.files().length, 5, 'and it goes once it is closed');
});

test('data of an older version is copied before it is brought up to date', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '以前的人');
  ctx.store.close();
  const main = path.join(it.folder, 'aeon.sqlite');
  const db = new DatabaseSync(main);
  db.exec('DROP TABLE pieces; DROP TABLE changes; PRAGMA user_version = 0');
  db.close();

  const again = it.open();
  assert.deepEqual(reasons(again), ['before-update']);
  const [{ name, residents }] = listCopies(again).copies;
  assert.equal(residents, 1);
  const copy = new DatabaseSync(path.join(it.folder, 'backups', name), { readOnly: true });
  assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'pieces'").get().n, 0, 'it is the data as the older version left it');
  copy.close();
  assert.deepEqual(it.files(), [name], 'in a single file');
  await it.add(again, '後來的人');
  await restoreCopy(again, name);
  assert.deepEqual(await names(again), ['以前的人']);
  again.store.close();
  it.open();
  assert.deepEqual(it.files().filter((file) => file.includes('before-update')).length, 1, 'only once');
});

// Its beginning, its middle, or all of it: the first does not open at all, the others do.
for (const [what, spoil] of [['gone from a file that is still there', () => Buffer.alloc(0)], ['no longer a database', (bytes) => bytes.fill(0, 0, 100)], ['damaged in the middle', (bytes) => bytes.fill(0x7f, bytes.length - 3 * 4096, bytes.length - 4096)]]) {
  test(`data that is ${what} gives way to the latest copy, if the person wants that`, async (context) => {
    const folder = mkdtempSync(path.join(tmpdir(), 'aeon-rescue-'));
    const before = process.env.AEON_DATA;
    process.env.AEON_DATA = folder;
    const opened = [];
    context.after(() => {
      process.env.AEON_DATA = before ?? '';
      for (const base of opened) base.close();
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    });
    const file = path.join(folder, 'aeon.sqlite');
    const base = openLocalAeon();
    await createResident(base.ctx, { name: '存過的人', persona: '測試用的居民。' });
    await makeCopy(base.ctx);
    await createResident(base.ctx, { name: '後來的人', persona: '測試用的居民。' });
    base.close();
    const bytes = spoil(readFileSync(file));
    writeFileSync(file, bytes);

    const said = [];
    const say = (text) => said.push(text);
    assert.equal(await openOrRescue({ say, ask: null }), null);
    assert.match(said.join(''), /資料檔打不開.*1 位居民、0 個世界.*start\.cmd/s);
    assert.equal(await openOrRescue({ say, ask: async () => '' }), null);
    assert.ok(readFileSync(file).equals(bytes), 'nothing is touched without a yes');

    const rescued = await openOrRescue({ say, ask: async (question) => { said.push(question); return 'y'; } });
    opened.push(rescued);
    assert.deepEqual(await names(rescued.ctx), ['存過的人']);
    const aside = readdirSync(folder).filter((name) => name.includes('.damaged-'));
    assert.equal(aside.length, 1);
    assert.ok(readFileSync(path.join(folder, aside[0])).equals(bytes), 'the damaged file is still there');
  });
}

test('the local copy before importing a file holds only the old data and can undo the exchange', async (context) => {
  const it = begin(context);
  const ctx = it.open();
  await it.add(ctx, '第一位');
  const backup = JSON.parse((await Array.fromAsync(exportAeon(ctx))).join(''));
  await it.add(ctx, '之後才來的人');
  await importAeon(ctx, { backup, replace: true });
  assert.deepEqual(await names(ctx), ['第一位']);
  const [copy] = listCopies(ctx).copies;
  assert.equal(copy.reason, 'before-replace');
  const saved = new DatabaseSync(path.join(it.folder, 'backups', copy.name), { readOnly: true });
  try {
    assert.deepEqual(saved.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND (name GLOB 'next_*' OR name GLOB 'last_*')").all(), []);
    assert.equal(saved.prepare('SELECT COUNT(*) AS n FROM restoring').get().n, 0);
  } finally {
    saved.close();
  }
  await restoreCopy(ctx, copy.name);
  assert.deepEqual(await names(ctx), ['第一位', '之後才來的人']);
});
