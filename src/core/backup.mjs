// Whole-AEON backup: writing one, and bringing in one that is there as a whole. Keys are left out: a backup never
// contains anything that opens a door. The way back is the same for all of them, see restore.mjs. The dashboard sends a
// file there in parts. For a program that has it as one text, this does all of it in one request.
import { FORMAT, lineTables, newerFormat, printOf, writeLines } from './backup-lines.mjs';
import { SAYS, Unsound, ensure } from './backup-says.mjs';
import { canonical, hashOf, startPrint } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { isObject, onlyFields, readFlag } from './input.mjs';
import { free } from './life-state.mjs';
import { verifyRecord } from './record.mjs';
import { finishRestore, goOn, stopRestore, takeWhole } from './restore.mjs';
import { isoTime } from './tx.mjs';
import { SAVED, TABLES } from '../store/schema.mjs';

const ERAS = ['eras', 'cast_profiles', 'blank_seats'];
// The tables that a file of each format does not have, because they came later.
const LACKING = {
  'aeon-backup-1': [...ERAS, 'lives', 'life_actions', 'origins', 'snapshots', 'research_copies', 'pieces'],
  'aeon-backup-2': [...ERAS, 'pieces'],
  'aeon-backup-3': ['pieces'],
  'aeon-backup-4': [],
};

// ---- Writing one ----

// How many rows are read at a time. After the first ones it depends on how long they are, so that a read stays small.
const FIRST_ROWS = 100;
const FEWEST_ROWS = 20;
const MOST_ROWS = 2000;
const READ_SIZE = 1024 * 1024;

// All of a backup is from the same moment. When what it holds changes while it is read, there is none. An AI that only asks
// how things are changes nothing but its connection.
async function readSteadily(store) {
  const mark = { where: { id: 'contents' } };
  const [before] = await store.list('changes', mark);
  return async (query) => {
    const [[now], rows] = await store.readAll([{ table: 'changes', ...mark }, query]);
    if (now?.stamp !== before?.stamp) throw new Error('the data changed while it was exported');
    return rows;
  };
}

// The rows of a table in the order they were written, a few at a time, each as the text it has in the file.
async function* readTexts(read, table, where) {
  const columns = ['rowid', ...Object.keys(TABLES[table])];
  let limit = FIRST_ROWS;
  for (let after = 0; after !== null;) {
    const rows = await read({ table, columns, where: { ...where, rowid: { gt: after } }, limit });
    const texts = rows.map(({ rowid: _, ...row }) => canonical(table === 'lives' ? { ...row, ...free } : row));
    if (texts.length) yield texts;
    after = rows.length === limit ? rows.at(-1).rowid : null;
    const length = texts.reduce((sum, text) => sum + text.length, 1);
    limit = Math.min(MOST_ROWS, Math.max(FEWEST_ROWS, Math.floor((READ_SIZE * texts.length) / length)));
  }
}

async function* writeBackup(store, { at, own }) {
  const read = await readSteadily(store);
  const tables = SAVED.map((table) => [table, readTexts(read, table, table === 'settings' ? { key: { nin: own } } : {})]);
  yield* writeLines({ format: FORMAT, at, tables });
}

// The text of the file, part by part, so even a large AEON takes little memory. On somebody's own computer it is read
// from a copy, and everybody can go on meanwhile. `own` names settings that belong to this place and not to its contents.
export async function* exportAeon(ctx, { own = [] } = {}) {
  const lent = await ctx.copies?.lend(ctx.store);
  try {
    yield* writeBackup(lent?.store ?? ctx.store, { at: isoTime(ctx.now()), own });
  } finally {
    lent?.close();
  }
}

// ---- Reading one that is there as a whole ----

// Version 4 used another table order and split a single text by character count.
const VERSION_FOUR = [
  'settings', 'eras', 'cast_profiles', 'blank_seats', 'residents', 'memory_versions', 'lessons', 'worlds', 'seats',
  'events', 'tasks', 'alerts', 'lives', 'life_actions', 'origins', 'snapshots', 'research_copies', 'pieces',
];

async function printTables(tables) {
  const print = startPrint();
  for (const table of VERSION_FOUR) {
    await print.add(`${table}\n`);
    for (const row of tables[table]) await print.add(`${canonical(row)}\n`);
  }
  return print.end();
}

export function fingerprintOf({ format, tables }) {
  const order = lineTables(format);
  if (order) return printOf(order.map((table) => [table, tables[table].map((row) => canonical(row))]));
  return format === 'aeon-backup-4' ? printTables(tables) : hashOf(tables);
}

// Its tables in the order of SAVED. Throws Unsound when this is not a file the way AEON wrote it.
async function readWhole({ format, exported_at: at, tables, fingerprint }) {
  ensure(typeof format === 'string', SAYS.notOurs);
  ensure(!newerFormat(format), SAYS.newer);
  const order = lineTables(format);
  ensure((order || Object.hasOwn(LACKING, format)) && isObject(tables), SAYS.notOurs);
  const required = order ?? VERSION_FOUR.filter((table) => !LACKING[format].includes(table));
  ensure(Object.keys(tables).every((name) => required.includes(name)), SAYS.format);
  ensure(required.every((table) => Array.isArray(tables[table]) && tables[table].every(isObject)), SAYS.incomplete);
  ensure(await fingerprintOf({ format, tables }) === fingerprint, SAYS.changed);
  return { exported_at: at, legacy: format !== FORMAT, tables: SAVED.map((table) => [table, tables[table] ?? []]) };
}

// Begins with a file that is there as a whole, and answers what comes next, like all of restore.mjs.
export async function restoreWhole(ctx, file, place) {
  let backup;
  try {
    backup = await readWhole(file);
  } catch (error) {
    if (!(error instanceof Unsound)) throw error;
    return { id: null, stage: 'refused', reason: error.message };
  }
  return takeWhole(ctx, backup, place);
}

// Goes on until there is nothing left to clear away.
async function clearUp(ctx, { id }, place, applied) {
  try {
    let now = await stopRestore(ctx, id, place);
    while (!['done', 'gone'].includes(now.stage)) now = await goOn(ctx, id, place);
  } catch (error) {
    // A later visit resumes cleanup. Never tell the caller to repeat a committed exchange.
    if (!applied) throw error;
  }
}

// All of it at once: use(what came out) decides what happens with a file that passed.
async function withWhole(ctx, file, place, use) {
  let now = await restoreWhole(ctx, file, place);
  if (!now.id) return use(now);
  let result;
  try {
    while (now.stage === 'check') now = await goOn(ctx, now.id, place);
    result = await use(now);
    return result;
  } finally {
    await clearUp(ctx, now, place, result?.imported);
  }
}

const refusal = ({ reason }) => new AeonError('invalid_backup', { zh: reason });

export function importAeon(ctx, input, place) {
  onlyFields(input, ['backup', 'replace']);
  const replace = readFlag(input, 'replace');
  return withWhole(ctx, isObject(input.backup) ? input.backup : {}, place, async (found) => {
    if (found.stage === 'refused') throw refusal(found);
    const { imported } = await finishRestore(ctx, found.id, { replace, seen: found.seen }, place);
    return { imported };
  });
}

const passed = (id, message) => ({ id, status: 'passed', message });

// Goes through everything a restore would refuse, and changes nothing. replaces: restoring it here would take the place
// of something.
const verifyBackup = (ctx, file, place) => withWhole(ctx, file, place, (found) => {
  if (found.stage === 'refused') return { kind: 'backup', ok: false, summary: refusal(found).zh, checks: [] };
  const { exported_at: at, contents, replaces } = found;
  return {
    kind: 'backup', ok: true, exported_at: at, contents, replaces, summary: '這份備份是完整的，可以還原。',
    checks: [
      passed('file', '檔案沒有缺漏，也沒有損壞。'),
      passed('content', `裡面有 ${contents.residents} 位居民、${contents.worlds} 個世界、${contents.events} 筆活動紀錄，都沒有被改過。`),
      { id: 'keys', status: 'skipped', message: 'AI 的連線不在檔案裡。放回來之後，到「連線」按「讓 AI 連進來」，就能建立新的。' },
    ],
  };
});

const isBackup = (file) => isObject(file) && String(file.format).startsWith('aeon-backup-');

// One door for both kinds of file, so nobody has to know which one they are holding.
export const verifyFile = async (ctx, file, place) => (isBackup(file) ? verifyBackup(ctx, file, place) : { kind: 'record', ...(await verifyRecord(ctx, file)) });
