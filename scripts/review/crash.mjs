// Criterion E: AEON is ended without warning in the middle of writes, again and again. What it had confirmed is still
// there, whatever it had not confirmed is there as a whole or not at all, and the data file is sound.
//   node scripts/review.mjs crash [--times 100] [--work folder] [--fresh]
// The folder keeps the data between runs, so a hundred times can be done in portions. The result is crash.json in it.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setImmediate as turn, setTimeout as wait } from 'node:timers/promises';
import { brokenRules, copyFiles, cutOffPages, examineCopies, readWhole, removeCopy } from './crash-check.mjs';
import { isLate, judgeWrites, keepBusy, openBook } from './crash-book.mjs';
import { startWriters } from './crash-writers.mjs';
import { startAeon } from './server.mjs';

const PORT = 8837;
const BUSY = [200, 1200]; // milliseconds of work before the end
const IMPORT_EVERY = 10;
const CUTS = 3;

const between = ([least, most]) => least + Math.random() * (most - least);

// Most of a request is reading and thinking. Half of the ends wait for the moment the file changes, to hit the writing.
async function untilWriting(data) {
  const file = path.join(data, 'aeon.sqlite-wal');
  const changed = () => statSync(file, { bigint: true }).mtimeNs;
  const [before, until] = [changed(), performance.now() + 1000];
  while (changed() === before && performance.now() < until) await turn();
}

// Whoever copies only the main file gets everything, as soon as AEON runs again.
function missingInMainFile({ data, work, book }) {
  const copy = path.join(work, 'alone.sqlite');
  copyFileSync(path.join(data, 'aeon.sqlite'), copy);
  try {
    return judgeWrites(copy, { book, underway: [] }).problems.map((problem) => `只有主檔時${problem}`);
  } catch (error) {
    return [`只有主檔時打不開：${error.message}`];
  } finally {
    removeCopy(copy);
  }
}

async function endWhileWriting({ data, work, book, during }) {
  const aeon = await startAeon({ data, port: PORT });
  const missing = missingInMainFile({ data, work, book });
  const state = { over: false, refused: 0, problems: [] };
  const { underway, number, write } = openBook(book);
  const before = book.confirmed.length;
  const writers = (await startWriters(aeon, { number, write, data })).map((work) => keepBusy(work, state));
  const busy = between(BUSY);
  await wait(busy);
  if (during) await untilWriting(data);
  state.over = true;
  await aeon.kill();
  await Promise.all(writers);
  return { what: '寫入', after: Math.round(busy), confirmed: book.confirmed.length - before, refused: state.refused, underway: [...underway], problems: [...missing, ...state.problems] };
}

// The entry about the import comes on top, and what an AI held goes back to the queue.
const isTaken = (now, backup) => now.tables.events.length === backup.tables.events.length + 1 && now.tables.events.some(({ kind }) => kind === 'backup_imported')
  && Object.keys(backup.tables).filter((table) => !['events', 'tasks'].includes(table)).every((table) => JSON.stringify(now.tables[table]) === JSON.stringify(backup.tables[table]))
  && now.tables.tasks.length === backup.tables.tasks.length;

// Everything is replaced by a backup, and AEON ends somewhere on the way. Before or after are both right.
async function endWhileReplacing({ data, book, backup, before, during }) {
  const aeon = await startAeon({ data, port: PORT });
  const busy = between([5, book.import_takes ?? 400]);
  const started = performance.now();
  const answer = aeon.api('POST', '/aeon/import', { backup, replace: true }).then(() => 'confirmed', (error) => (isLate(error) ? 'unanswered' : error.message));
  const early = await Promise.race([answer, during ? untilWriting(data) : wait(busy, null)]);
  if (early === 'confirmed') book.import_takes = performance.now() - started;
  await aeon.kill();
  const outcome = await answer;
  return {
    what: '整份換掉', after: Math.round(busy), confirmed: 0, underway: [], problems: ['confirmed', 'unanswered'].includes(outcome) ? [] : [outcome],
    judge(now) {
      const isNew = isTaken(now, backup);
      const isOld = !isNew && now.fingerprint === before.fingerprint;
      if (isNew) book.confirmed = [];
      if (outcome === 'confirmed' ? isNew : isNew || isOld) return { result: isNew ? '全部換好' : '全部沒動', problems: [] };
      return { result: '不明', problems: ['換到一半，或回報成功卻沒有換'] };
    },
  };
}

// A computer without power also loses what had not reached the disk. The same files with the end of the latest writes
// missing must open just as well, the way they were a little earlier.
function cutShort(file, copy) {
  const cuts = copyFiles(file, copy) ? CUTS : 0;
  const problems = [];
  for (let cut = 0; cut < cuts; cut += 1) {
    const lost = Math.random();
    copyFiles(file, copy, lost);
    problems.push(...brokenRules(copy).map((rule) => `少了最後 ${Math.round(lost * 100)}% 的寫入：${rule}`));
  }
  return { cuts, problems };
}

async function examine({ data, work, book }, { judge, underway, ...outcome }) {
  const [file, copy] = [path.join(data, 'aeon.sqlite'), path.join(work, 'examined.sqlite')];
  copyFiles(file, copy);
  const cut = cutOffPages(copy);
  const problems = [...outcome.problems, ...brokenRules(copy)];
  const whole = await readWhole(copy);
  const judged = judge?.(whole);
  const { open, problems: lost } = judgeWrites(copy, { book, underway });
  const [power, copies] = [cutShort(file, copy), examineCopies(data)];
  problems.push(...(judged?.problems ?? []), ...lost, ...power.problems, ...copies.problems);
  removeCopy(copy);
  return { whole, row: { ...outcome, cut, cuts: power.cuts, half_copied: copies.halfCopied, open, ...(judged && { result: judged.result }), known: book.confirmed.length, problems } };
}

const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);

function summarise(rows) {
  const open = rows.flatMap((row) => row.open);
  const count = (list, test) => list.filter(test).length;
  const replaced = rows.filter(({ what }) => what === '整份換掉');
  return {
    強制結束: rows.length, 其中正在寫入時有請求還沒回答: count(rows, (row) => row.open.length > 0), 已回報成功的寫入: rows.reduce((sum, row) => sum + row.confirmed, 0),
    結束時檔案裡有寫到一半的頁: count(rows, (row) => row.cut > 0), 結束時還沒回答的寫入: open.length, 結果整筆都在: count(open, (entry) => entry.endsWith('whole')), 結果整筆都不在: count(open, (entry) => entry.endsWith('none')),
    結束時備份存到一半: count(rows, (row) => row.half_copied), 再截掉最後一段寫入來模擬斷電: rows.reduce((sum, row) => sum + row.cuts, 0),
    整份換掉時結束: replaced.length, 換好了: count(replaced, (row) => row.result === '全部換好'), 沒有動: count(replaced, (row) => row.result === '全部沒動'),
    有問題: count(rows, (row) => row.problems.length > 0),
  };
}

export async function measureCrashes(subject, { work: root, times = '100', fresh }) {
  const work = path.join(root, 'crash');
  const data = path.join(work, 'data');
  if (fresh) rmSync(work, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  const [bookFile, resultFile] = [path.join(work, 'book.json'), path.join(work, 'crash.json')];
  const book = readJson(bookFile, { last: 0, confirmed: [] });
  const { rows } = readJson(resultFile, { rows: [] });
  let whole = null;
  while (rows.length < Number(times)) {
    const isImport = whole && book.backup && rows.length % IMPORT_EVERY === IMPORT_EVERY - 1;
    const ended = isImport ? await endWhileReplacing({ data, book, backup: book.backup, before: whole, during: rows.length % (2 * IMPORT_EVERY) < IMPORT_EVERY }) : await endWhileWriting({ data, work, book, during: rows.length % 2 === 0 });
    const examined = await examine({ data, work, book }, ended);
    whole = examined.whole;
    // Another state to go back to, so that every import really changes everything.
    if (rows.length % IMPORT_EVERY === 4) book.backup = whole;
    rows.push(examined.row);
    writeFileSync(bookFile, JSON.stringify(book));
    writeFileSync(resultFile, `${JSON.stringify({ at: new Date().toISOString(), summary: summarise(rows), rows }, null, 1)}\n`);
    const { what, after, confirmed, open, result, problems } = examined.row;
    console.log(`${String(rows.length).padStart(3)}  ${what} ${after} 毫秒後結束，確認過 ${confirmed}，沒回答 ${open.join('、') || result || '0'}${problems.length ? `，問題：${problems.slice(0, 3).join('；')}` : ''}`);
  }
  console.log(summarise(rows));
  if (rows.some(({ problems }) => problems.length)) process.exitCode = 1;
}
