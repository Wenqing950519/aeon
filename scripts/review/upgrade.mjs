// Criterion E: an AEON of an earlier version, with everything in it that version could make, is brought up to date.
//   node scripts/review.mjs upgrade [--from 2e80214] [--work folder]
// Once the way it happens on somebody's computer, with the real programs one after the other, and once the way it happens
// online: the numbered files of migrations/ on a D1 database, the earlier program on the new tables, and back again.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { readGiven } from '../../src/core/pieces.mjs';
import { describeProgress } from '../../src/core/progress.mjs';
import { CATCH_UP } from '../../src/store/schema.mjs';
import { migrationFiles } from '../../test/engine.mjs';
import { readWhole } from './crash-check.mjs';
import { openOnlineDatabases } from './d1.mjs';
import { loadFrom, speak, startAeon } from './server.mjs';
import { fill, goOn, pages } from './upgrade-contents.mjs';
import { copyAt } from './workspace.mjs';

const FIRST_VERSION = '2e80214';
const PORT = 8847;
const ORIGIN = 'http://127.0.0.1:8800';

// The rows of every table the earlier version knew, with the columns it knew.
async function rowsOf(tables, ask) {
  const rows = {};
  for (const [table, columns] of Object.entries(tables)) rows[table] = (await ask(`SELECT ${Object.keys(columns).join(', ')} FROM ${table} ORDER BY rowid`)).map((row) => ({ ...row }));
  return rows;
}

async function rowsInFile(tables, file) {
  const db = new DatabaseSync(file);
  try {
    return await rowsOf(tables, (sql) => db.prepare(sql).all());
  } finally {
    db.close();
  }
}

const counts = (rows) => Object.fromEntries(Object.entries(rows).map(([table, list]) => [table, list.length]));

// What changed although nobody did anything. Each entry of the earlier version has to be the same to the letter.
const changed = (before, after) => Object.keys(before).flatMap((table) => {
  if (before[table].length !== after[table].length) return [`${table}：原本 ${before[table].length} 筆，現在 ${after[table].length} 筆`];
  const different = before[table].filter((row, index) => !isDeepStrictEqual(row, after[table][index]));
  return different.length ? [`${table}：${different.length} 筆不一樣，例如 ${JSON.stringify(different[0]).slice(0, 200)}`] : [];
});

async function openAll(aeon, facts) {
  const refused = [];
  for (const page of pages(facts)) await aeon.api('GET', page).catch((error) => refused.push(error.message));
  return refused;
}

const parsed = (text) => (typeof text === 'string' ? JSON.parse(text) : text);

// Bringing a backup in says some things in another way, and here both sides say them alike. A claimed task waits again,
// because the key that held it is not in the file. What an AI was given is kept in parts that many answers share, so it
// is put together before it is compared. The entry that tells about the import is left out.
async function meaning({ tables }) {
  const { pieces = [], ...rest } = tables;
  const parts = { list: async (_, { where }) => pieces.filter(({ id }) => where.id.in.includes(id)) };
  const tasks = [];
  for (const { result, ...task } of tables.tasks) {
    const { given, packet, ...own } = result ?? {};
    const waiting = task.status === 'claimed' && { status: 'open', claimed_by: null, lease_until: null };
    tasks.push({ ...task, ...waiting, outcome: parsed(task.outcome), result: own, seen: await readGiven(parts, { result }) });
  }
  const worlds = tables.worlds.map((world) => ({ ...world, progress: world.progress && [describeProgress(world), describeProgress(world, Object.keys(parsed(world.progress).alone).sort())] }));
  return { ...rest, tasks, worlds, events: tables.events.filter(({ kind }) => kind !== 'backup_imported') };
}

// The tables where the second backup does not say what the first one says. An earlier version knew fewer columns.
async function differences(first, second) {
  const [before, after] = [await meaning(first), await meaning(second)];
  const same = (row, other) => Object.entries(row).every(([column, value]) => value === undefined || isDeepStrictEqual(value, other[column]));
  return Object.keys(before).filter((table) => before[table].length !== after[table].length || !before[table].every((row, index) => same(row, after[table][index])));
}

async function onComputer({ work, old, tables }) {
  const data = path.join(work, 'data');
  const file = path.join(data, 'aeon.sqlite');
  const results = {};
  const use = async (program, visit, folder = data) => {
    const aeon = await startAeon({ data: folder, port: PORT, program });
    try {
      return await visit(aeon);
    } finally {
      await aeon.stop();
    }
  };
  const facts = await use(old, fill);
  const backup = await use(old, (aeon) => aeon.api('GET', '/aeon/export'));
  const before = await rowsInFile(tables, file);
  results.原有的資料 = counts(before);

  results.更新後打不開的頁 = await use('.', (aeon) => openAll(aeon, facts));
  results.更新後變了的資料 = changed(before, await rowsInFile(tables, file));
  const copies = readdirSync(path.join(data, 'backups')).filter((name) => name.includes('before-update'));
  results.更新前自動留的備份 = copies.length;

  const back = path.join(work, 'back');
  mkdirSync(back, { recursive: true });
  cpSync(path.join(data, 'backups', copies[0]), path.join(back, 'aeon.sqlite'));
  results.用那份備份退回舊版後打不開的頁 = await use(old, (aeon) => openAll(aeon, facts), back);
  results.用那份備份退回舊版後變了的資料 = changed(before, await rowsInFile(tables, path.join(back, 'aeon.sqlite')));

  await use('.', (aeon) => goOn(aeon, facts));
  const whole = await readWhole(file);
  results.更新後繼續做事再匯出 = `${whole.tables.events.length} 筆紀錄，檢查通過`;

  const other = path.join(work, 'other');
  const again = await use('.', async (aeon) => {
    await aeon.api('POST', '/aeon/import', { backup: whole });
    return aeon.api('GET', '/aeon/export');
  }, other);
  results.匯入空白紀元後不同的表 = await differences(whole, again);
  results.舊版的備份檔匯入新版後不同的表 = await use('.', async (aeon) => {
    await aeon.api('POST', '/aeon/import', { backup, replace: true });
    return differences(backup, await aeon.api('GET', '/aeon/export'));
  }, other);
  return results;
}

async function openOnline(program, db) {
  const [{ createAeon }, { createHandler }, { openD1Store }] = await Promise.all(['src/core/aeon.mjs', 'src/http/handler.mjs', 'src/store/d1.mjs'].map((file) => loadFrom(program, file)));
  const handle = createHandler({ ctx: createAeon({ store: openD1Store(db) }), isAdmin: () => true, readGlossary: async () => '', readGuide: async () => '' });
  return speak(ORIGIN, async ({ method, path: target, headers, body }) => {
    const answer = await handle(new Request(ORIGIN + target, { method, headers: { 'content-type': 'application/json', ...headers }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) }));
    return { status: answer.status, bytes: Buffer.from(await answer.arrayBuffer()) };
  });
}

async function online({ old, tables, fromMigrations }) {
  const { engine, databases: { DB, OTHER }, stop } = await openOnlineDatabases(['DB', 'OTHER']);
  const apply = async (db, files) => {
    for (const { statements } of files) await db.batch(statements.map((statement) => db.prepare(statement)));
  };
  const ask = (db) => async (sql) => (await db.prepare(sql).all()).results;
  const results = { 引擎: engine };
  try {
    const files = migrationFiles();
    await apply(DB, files.slice(0, fromMigrations));
    const before = await openOnline(old, DB);
    const facts = await fill(before);
    const rows = await rowsOf(tables, ask(DB));
    results.原有的資料 = counts(rows);
    await apply(DB, files.slice(fromMigrations));
    results.資料表更新後變了的資料 = changed(rows, await rowsOf(tables, ask(DB)));
    // Between the new tables and the new program, and after a way back, the earlier program works on the new tables.
    results.舊程式在新資料表上打不開的頁 = await openAll(before, facts);
    await goOn(before, facts);
    const now = await openOnline('.', DB);
    await DB.batch(CATCH_UP.map((statement) => DB.prepare(statement))); // The last thing scripts/deploy.mjs does.
    results.換上新程式後打不開的頁 = await openAll(now, facts);
    await now.api('POST', `/worlds/${facts.market}/demo-round`, {});
    const backup = await now.api('GET', '/aeon/export');
    await apply(OTHER, files);
    const other = await openOnline('.', OTHER);
    await other.api('POST', '/aeon/import', { backup });
    results.匯入另一個線上紀元後不同的表 = await differences(backup, await other.api('GET', '/aeon/export'));
  } finally {
    await stop();
  }
  return results;
}

export async function measureUpgrade(subject, { work: root, from = FIRST_VERSION }) {
  const work = path.join(root, 'upgrade');
  const old = copyAt(path.join(work, 'old', 'aeon'), from);
  for (const place of ['data', 'back', 'other']) rmSync(path.join(work, place), { recursive: true, force: true });
  const { TABLES } = await loadFrom(old, 'src/store/schema.mjs');
  const fromMigrations = existsSync(path.join(old, 'migrations')) ? readdirSync(path.join(old, 'migrations')).length : 0;
  const results = { from, at: new Date().toISOString(), 自己的電腦: await onComputer({ work, old, tables: TABLES }), 線上: await online({ old, tables: TABLES, fromMigrations }) };
  writeFileSync(path.join(work, 'upgrade.json'), `${JSON.stringify(results, null, 1)}\n`);
  console.log(results);
}
