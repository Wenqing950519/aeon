// Putting a backup back, however large it is. The file comes in parts. What is in it is put together beside everything
// that is there now, checked there, and in the end changes places with it in one step, see store/twins.mjs. Until then
// nothing that people use is touched. So whatever ends it halfway, a closed page, a lost line or a stopped program, leaves
// AEON the way it was, and somebody can simply start again.
//
// Each request does a part of the work and answers with what comes next:
//   clear    something is left of an earlier one and goes first
//   read     the part of the file from byte `from` on, at most `take` bytes
//   check    it is all there and is looked through
//   ready    it can be put back; with what is in it and what that would cost
//   tidy     it is back, and what was there before is cleared away
//   done     nothing is left to do
//   refused  it cannot be put back, and why
//   stop     somebody gave it up, and what came in is cleared away
//   gone     nothing is left of it
// There is one at a time. A new one ends the one before, and whoever goes on with that one is told so.
//
// place: { own, limits }
//   own     names settings that belong to this place and not to its contents, such as the password
//   limits  how much fits here. In bytes: `largest` is a file that comes in parts, or null when only the room there is
//           limits it, `whole` one that comes at once, and `part` what comes with one request. In rows: `rows` is what one
//           request looks at or clears away
import { contentsOf, countMissing, workingNow } from './backup-cost.mjs';
import { amountOf, goOnChecking, startCheck } from './backup-check.mjs';
import { FORMAT, START, UnreadableFile, isEnd, lineTables, newerFormat, readLines, splitLines } from './backup-lines.mjs';
import { takeIn } from './backup-rows.mjs';
import { SAYS, Unsound, ensure } from './backup-says.mjs';
import { AeonError } from './errors.mjs';
import { onlyFields, readFlag, readInteger } from './input.mjs';
import { keepKeysOutOfContent } from './keys.mjs';
import { newId } from './random.mjs';
import { ADMIN } from './settings.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';
import { ConflictError, DoubleError, SAVED, SHAPE } from '../store/schema.mjs';
import { nextOf } from '../store/twins.mjs';

const TOGETHER = 500; // rows of a file that is there as a whole, in one commit
const DAY = 86_400_000;
export const MOST_TAKEN = 4; // times the usual part, for a row that is longer than one

// ---- One attempt ----

const MB = 1024 * 1024;
export const ONLINE = { largest: 250 * MB, whole: 10 * MB, part: 2 * MB, rows: 20_000 };

async function openAttempt(ctx, id, { own = [], limits = ONLINE } = {}) {
  const row = await ctx.store.get('restoring', { id });
  if (row?.state.shape !== SHAPE) throw new AeonError('restore_over');
  return { ctx, own, limits, id, turn: row.turn, state: row.state, take: limits.part, next: nextOf(ctx.store) };
}

const saving = ({ id, turn, state, ctx }) => ({ op: 'update', table: 'restoring', where: { id, turn }, patch: { turn: turn + 1, at: isoTime(ctx.now()), state }, expect: 1 });

// Whatever is written goes together with how far this has come. When somebody else went on with it meanwhile, neither is.
async function save(attempt, ops = []) {
  await attempt.ctx.store.commit([saving(attempt), ...ops]);
  attempt.turn += 1;
}

const refuse = (state, reason) => Object.assign(state, { stage: 'refused', reason });

// ---- Clearing away ----

// As much of what is left of a second set of tables as fits into this request. A long table goes a part at a time.
async function clearSome({ ctx: { store }, state, limits: { rows: most } }, work) {
  const left = await store.leftovers();
  const amounts = new Map();
  const ops = [];
  let isLong = false;
  for (const { owner, ...op } of left) {
    if (work.left <= 0 || isLong) break;
    if (!amounts.has(owner)) amounts.set(owner, await store.count(owner));
    isLong = op.kind === 'TABLE' && amounts.get(owner) > most;
    ops.push(isLong ? { op: 'shorten', table: owner, most } : op);
    work.left -= isLong ? most : amounts.get(owner) + 1;
  }
  const done = isLong ? ops.length - 1 : ops.length;
  state.total = Math.max(state.total, left.length);
  state.done = state.total - left.length + done;
  return { ops, isLast: done === left.length };
}

// ---- The stages that go on by themselves ----

const enter = (state, stage) => Object.assign(state, { stage, done: 0, total: 0 });

const STAGES = {
  async clear(attempt, work) {
    const { ops, isLast } = await clearSome(attempt, work);
    if (isLast) enter(attempt.state, 'read');
    await save(attempt, isLast ? [...ops, { op: 'begin' }] : ops);
  },

  async check(attempt, work) {
    const { state, next } = attempt;
    let ops = [];
    try {
      const found = await goOnChecking(next, state.check, work.left);
      ops = found.ops;
      state.done += found.looked;
      if (state.check.step === null) state.stage = 'ready';
    } catch (error) {
      if (!(error instanceof Unsound)) throw error;
      refuse(state, error.message);
    }
    work.left = 0;
    await save(attempt, ops);
  },

  async tidy(attempt, work) {
    const { ops, isLast } = await clearSome(attempt, work);
    if (isLast) attempt.state.stage = 'done';
    await save(attempt, ops);
  },

  async stop(attempt, work) {
    const { ops, isLast } = await clearSome(attempt, work);
    if (isLast) attempt.state.stage = 'gone';
    await save(attempt, ops);
    if (isLast) await attempt.ctx.store.commit([{ op: 'delete', table: 'restoring', where: { id: attempt.id } }]);
  },
};

async function carryOn(attempt) {
  const work = { left: attempt.limits.rows };
  while (work.left > 0 && STAGES[attempt.state.stage]) await STAGES[attempt.state.stage](attempt, work);
}

// ---- What the person is told ----

// Every table that will be replaced matters, even if all that is left is the log of a cleared demo.
// Empty here means that only the receiving site's own settings remain.
const replacedTables = (own) => [...SAVED, 'keys'].map((table) => ({ table, where: table === 'settings' ? { key: { nin: own } } : {} }));

async function holdsAnything({ store }, own) {
  const checks = replacedTables(own).map((query) => ({ ...query, columns: ['rowid'], limit: 1 }));
  return (await store.readAll(checks)).some((rows) => rows.length);
}

// This stamp moves for a change to the data, not for a connection merely checking in.
// The absence of a stamp matters too: it is how the first write to an empty AEON is noticed.
const mark = { id: 'contents' };
const stampOf = async ({ store }) => (await store.get('changes', mark))?.stamp ?? null;

async function requireSeen(ctx, seen) {
  if (await stampOf(ctx) !== seen) throw new AeonError('data_moved_on');
  if (ctx.require) ctx.require('changes', seen === null ? mark : { ...mark, stamp: seen }, seen === null ? 0 : 1);
}

// No key is in a file, so none of the present ones outlives it.
async function describeReady({ ctx, next, own, state }) {
  const inside = await contentsOf(next);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const seen = await stampOf(ctx);
    const [newer, keys, replaces, present, alerts] = await Promise.all([
      countMissing(ctx.store, next), ctx.store.list('keys', { where: { revoked_at: null }, columns: ['id', 'label', 'expires_at'] }),
      holdsAnything(ctx, own), contentsOf(ctx.store), ctx.store.count('alerts'),
    ]);
    if (seen === await stampOf(ctx)) {
      return { exported_at: state.exported_at, ...inside, newer, closes: workingNow(ctx, keys), replaces, seen, present_counts: { ...present.contents, alerts } };
    }
  }
  throw new AeonError('busy');
}

const progress = ({ state: { done, total } }) => ({ done: Math.min(done, total), total });
const ANSWERS = {
  clear: progress,
  read: ({ state, take }) => ({ from: state.from, take, size: state.size }),
  check: progress,
  ready: describeReady,
  tidy: (attempt) => ({ ...progress(attempt), imported: attempt.state.counts }),
  done: ({ state }) => ({ imported: state.counts }),
  refused: ({ state }) => ({ reason: state.reason }),
  stop: progress,
  gone: () => ({}),
};

const answerFor = async (attempt) => ({ id: attempt.id, stage: attempt.state.stage, ...await ANSWERS[attempt.state.stage](attempt) });

// Does `use` and as much of what follows as fits into a request. When somebody else did the same meanwhile, for example
// because a request came twice, the answer is how far it has come.
async function attend(ctx, id, place, use) {
  const attempt = await openAttempt(ctx, id, place);
  try {
    await use(attempt);
    await carryOn(attempt);
    return await answerFor(attempt);
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    return answerFor(await openAttempt(ctx, id, place));
  }
}

// ---- Beginning ----

async function begin(ctx, about) {
  const id = newId(ctx, 'back');
  const state = { stage: 'clear', done: 0, total: 0, shape: SHAPE, from: 0, place: START, counts: {}, check: startCheck(), problem: null, ...about };
  await ctx.store.commit([
    { op: 'delete', table: 'restoring', where: {} },
    { op: 'insert', table: 'restoring', row: { id, turn: 0, at: isoTime(ctx.now()), state } },
  ]);
  return id;
}

// size: how many bytes the file has.
export async function beginRestore(ctx, input, place) {
  onlyFields(input, ['size']);
  const size = readInteger(input, 'size', { min: 1, max: Number.MAX_SAFE_INTEGER });
  if (size > (place.limits.largest ?? size)) throw new AeonError('too_large');
  return goOn(ctx, await begin(ctx, { size }), place);
}

// ---- Reading ----

async function takeRows(attempt, { table, rows }) {
  const { state, next } = attempt;
  state.counts[table] = (state.counts[table] ?? 0) + rows.length;
  if (!rows.length || state.problem) return;
  try {
    await save(attempt, await takeIn({ table, rows, next, tally: state.check.tally }));
  } catch (error) {
    if (!(error instanceof Unsound || error instanceof DoubleError)) throw error;
    // Whether the file was changed since it was exported is known only at its end, and says more than this.
    state.problem = error instanceof Unsound ? error.message : SAYS.rows;
  }
}

// A backup must bring no password of its own, nor take the place of the one that is here.
const withoutOwn = ({ table, rows }, own) => ({ table, rows: table === 'settings' ? rows.filter(({ key }) => !own.includes(key)) : rows });

async function closeFile({ state, next }, isWhole) {
  if (!isWhole || state.problem) return refuse(state, isWhole ? state.problem : SAYS.changed);
  return Object.assign(enter(state, 'check'), { total: await amountOf(next) });
}

function openFile(state, { format, exported_at: at }) {
  ensure(lineTables(format), newerFormat(format) ? SAYS.newer : SAYS.format);
  state.exported_at = at;
  state.check.tally.legacy = format !== FORMAT;
}

// Goes through the lines and writes the rows of one table after the other. ends: where each line ends in the file.
async function readPart(attempt, lines, ends) {
  const { state } = attempt;
  let waiting = null;
  const write = async () => {
    if (waiting) await takeRows(attempt, withoutOwn(waiting, attempt.own));
    waiting = null;
  };
  for await (const found of readLines(state.place, lines)) {
    // What is written now, is written with the place before these lines: they are not in it yet.
    if (waiting && found.table !== waiting.table) await write();
    if (found.table) waiting = { table: found.table, rows: [...waiting?.rows ?? [], ...found.rows] };
    Object.assign(state, { from: ends[found.lines - 1], ...(found.place && { place: found.place }) });
    if (found.head) openFile(state, found.head);
    if ('is_whole' in found) {
      ensure(state.from === state.size, SAYS.broken);
      await closeFile(attempt, found.is_whole);
    }
  }
  await write();
  await save(attempt);
}

// A part of the file. One that came twice or too early changes nothing: the answer says where to go on.
export const receivePart = (ctx, id, { from, bytes }, place) => attend(ctx, id, place, async (attempt) => {
  const { state, limits } = attempt;
  if (state.stage !== 'read' || from !== state.from) return;
  const isLast = from + bytes.length === state.size;
  try {
    ensure(bytes.length > 0 && from + bytes.length <= state.size && (!isLast || isEnd(bytes)), SAYS.cutOff);
    const { lines, ends, text } = splitLines(bytes, isLast);
    keepKeysOutOfContent(text);
    await readPart(attempt, lines, ends.map((end) => from + end));
    // Not a single place to stop at, because one row is longer than all of this. The next time a longer part comes.
    ensure(state.stage !== 'read' || state.from > from || bytes.length < limits.part * MOST_TAKEN, SAYS.tooLong);
  } catch (error) {
    if (!(error instanceof Unsound || error instanceof UnreadableFile)) throw error;
    refuse(state, error instanceof Unsound ? error.message : SAYS.broken);
    await save(attempt);
  }
  if (state.from === from) attempt.take = Math.min(2 * bytes.length, limits.part * MOST_TAKEN);
});

// A backup that is there as a whole already. tables: [name, rows] in the order of SAVED. It goes the same way.
export async function takeWhole(ctx, { exported_at: at, tables, legacy }, place) {
  const id = await begin(ctx, { exported_at: at });
  let ready = await goOn(ctx, id, place);
  while (ready.stage === 'clear') ready = await goOn(ctx, id, place);
  return attend(ctx, id, place, async (attempt) => {
    attempt.state.check.tally.legacy = legacy;
    for (const [table, all] of tables) {
      const { rows } = withoutOwn({ table, rows: all }, attempt.own);
      for (let first = 0; first < rows.length || first === 0; first += TOGETHER) await takeRows(attempt, { table, rows: rows.slice(first, first + TOGETHER) });
    }
    await closeFile(attempt, true);
    await save(attempt);
  });
}

// ---- Going on, and the end ----

export const goOn = (ctx, id, place) => attend(ctx, id, place, () => {});

async function requireEmpty(tx, own) {
  if (await holdsAnything(tx, own)) throw new AeonError('aeon_not_empty');
  for (const { table, where } of replacedTables(own)) tx.require(table, where, 0);
}

// One commit for the exchange and for the entry that tells about it: a failure halfway leaves everything as it was.
const changePlaces = (ctx, id, place, { replace, seen }) => transact(ctx, async (tx) => {
  const attempt = await openAttempt(ctx, id, place);
  const { state, own, next, turn } = attempt;
  if (state.stage !== 'ready') return; // The same request came twice, and the other one was faster.
  tx.require('restoring', { id, turn });
  if (!replace) await requireEmpty(tx, own);
  await requireSeen(tx, seen);
  const [newest] = await next.list('events', { where: { world_id: AEON_LOG }, order: '-seq', limit: 1 });
  for (const table of ['keys', 'life_sessions']) tx.remove(table, {});
  tx.remove('settings', { key: { nin: own } });
  tx.exchange();
  tx.replaceLog(AEON_LOG, newest);
  tx.event(AEON_LOG, { kind: 'backup_imported', actor: ADMIN, data: { exported_at: state.exported_at, replaced: replace, counts: state.counts } });
  enter(state, 'tidy');
  const { where, patch } = saving(attempt);
  tx.update('restoring', where, patch);
  return answerFor(attempt);
});

// replace: what is there now may go. Without it only an AEON that nobody has used yet takes a backup.
export async function finishRestore(ctx, id, input, place) {
  onlyFields(input, ['replace', 'seen']);
  const replace = readFlag(input, 'replace');
  const { seen } = input;
  const { state, own } = await openAttempt(ctx, id, place);
  if (state.stage === 'ready') {
    if (!replace && await holdsAnything(ctx, own)) throw new AeonError('aeon_not_empty');
    // Where AEON keeps copies of its data, what is about to go is one of them.
    try {
      await requireSeen(ctx, seen);
      if (replace) await ctx.copies?.make(ctx.store, 'before-replace');
      const applied = await changePlaces(ctx, id, place, { replace, seen });
      if (applied) return applied;
    } catch (error) {
      // Another finish may have completed the exchange between checking the state and reading a staged table.
      const current = await openAttempt(ctx, id, place);
      if (!['tidy', 'done'].includes(current.state.stage)) throw error;
      return answerFor(current);
    }
  }
  // Once exchanged it is a success, even if subsequent cleanup needs another request.
  return answerFor(await openAttempt(ctx, id, place));
}

// Gives it up. What is back already stays back.
export const stopRestore = (ctx, id, place) => attend(ctx, id, place, async (attempt) => {
  if (['tidy', 'done'].includes(attempt.state.stage)) return;
  enter(attempt.state, 'stop');
  await save(attempt);
});

// Clears away what nobody will go on with: the end of one that nobody waited for, and whatever was left alone for a day.
// Called now and then, and each time it does as much as fits into a request.
export async function clearAbandoned(ctx) {
  const [row] = await ctx.store.list('restoring');
  if (!row || row.state.stage === 'done') return;
  const isLeft = ['tidy', 'refused', 'stop'].includes(row.state.stage) || row.state.shape !== SHAPE || ctx.now() - Date.parse(row.at) > DAY;
  if (!isLeft) return;
  const state = row.state.stage === 'tidy' ? row.state : enter(row.state, 'stop');
  try {
    await carryOn({ ctx, limits: ONLINE, id: row.id, turn: row.turn, state });
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error; // Somebody else is at it.
  }
}
