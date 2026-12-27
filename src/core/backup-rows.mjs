// The rows of a backup on their way in, some of one table at a time. A file can have a correct fingerprint and still be
// made up, so each row is looked at by itself and together with what it points at, which came in before it. What takes a
// whole log or a whole life to tell comes later, see backup-check.mjs.
//
// next: the second set of tables, see store/twins.mjs. tally: what is counted for the end.
import { READING_CHECKS, recoverWorks } from './backup-reading.mjs';
import { RESEARCH_CHECKS, countEntries } from './backup-research.mjs';
import { Unsound, SAYS, ensure } from './backup-says.mjs';
import { hashOf, sameValue } from './canonical.mjs';
import { isCopy, isPerson, isStudy } from './identity.mjs';
import { isObject } from './input.mjs';
import { rowsBy, rowsById } from './lookup.mjs';
import { memoryHash } from './memory.mjs';
import { outcomeOf, readOutcome } from './outcome.mjs';
import { fold, idOf, pointersIn } from './pieces.mjs';
import { withReviews } from './tidy.mjs';
import { TABLES } from '../store/schema.mjs';
import { listTemplates } from '../templates/index.mjs';
import { isSeatName } from '../templates/shape.mjs';
import { hasFields, isListOf, isOneOf, isText, isWhole } from '../templates/soundness.mjs';

const DECISIONS = ['decision', 'step'];
export const ANSWERED = ['done', 'skipped'];

const isWorldRow = hasFields({
  config: isObject, seed: isWhole, round: isWhole, revision: isWhole, limits: hasFields({ max_rounds: isWhole }), mode: isOneOf('auto', 'manual'),
  status: isOneOf('draft', 'running', 'paused', 'limit_reached', 'finished'), round_status: isOneOf('idle', 'collecting', 'ready', 'hosting'),
});

const isTemplate = (id) => listTemplates().templates.some((template) => template.id === id);

const isStep = hasFields({ action: isObject, observation: isObject });

function isEvent({ round, actor, data, kind }) {
  if (!isWhole(round) || !isObject(actor) || !isObject(data)) return false;
  if (DECISIONS.includes(kind)) return isSeatName(data.seat) && hasFields({ kind: isText })(data.action);
  return data.seat == null || isSeatName(data.seat);
}

const isMemory = hasFields({ text: isText, kind: isText, importance: isWhole });

// A report, and what became of the tidied memory it may have brought along.
const isAssignment = ({ status, result, review }) => (review == null || isOneOf('pending', 'used', 'dropped', 'replaced')(review))
  && (status !== 'done' || (isObject(result?.report) && isListOf(isMemory)(result.report.memory_items ?? [])));

function isTask({ kind, status, round, seat, result, review }) {
  if (!isWhole(round) || !(seat == null || isSeatName(seat)) || !(result == null || isObject(result))) return false;
  if (kind === 'assignment') return isAssignment({ status, result, review });
  if (kind !== 'turn') return true;
  if (!isListOf(isStep)(result?.steps ?? [])) return false;
  return isSeatName(seat) && (!ANSWERED.includes(status) || isObject(result?.action) || Boolean(result?.steps));
}

// ---- Every value fits its column ----

const isNothing = (value) => value === null || value === undefined;
const FITS = {
  'TEXT PRIMARY KEY': isText, 'TEXT NOT NULL': isText, TEXT: (value) => isNothing(value) || isText(value),
  BOOL: (value) => isNothing(value) || typeof value === 'boolean', JSON: () => true,
};
const fits = (column, type, value) => (FITS[type] ?? Number.isSafeInteger)(value)
  && (isNothing(value) || !/(?:^|_)at$/.test(column) || !Number.isNaN(Date.parse(value)));

// These came with their own format and never lacked a column.
const WHOLE = ['lives', 'life_actions', 'origins', 'snapshots', 'research_copies', ...Object.keys(READING_CHECKS), ...Object.keys(RESEARCH_CHECKS)];
const isWholeRow = (types, row) => types.every(([column, type]) => Object.hasOwn(row, column) && (type !== 'BOOL' || typeof row[column] === 'boolean') && (!type.startsWith('INTEGER') || isWhole(row[column])));

function checkColumns(table, rows) {
  const types = Object.entries(TABLES[table]);
  for (const row of rows) {
    ensure(isObject(row) && Object.keys(row).every((column) => Object.hasOwn(TABLES[table], column)), SAYS.incomplete);
    ensure(types.every(([column, type]) => fits(column, type, row[column])), table === 'worlds' ? SAYS.world(row.name) : SAYS.rows);
    ensure(!WHOLE.includes(table) || isWholeRow(types, row), SAYS.lives);
  }
}

// ---- What each table has to say about its rows ----

const pick = (rows, column) => rows.map((row) => row[column]);
const ownersOf = (next, ids) => rowsById(next, 'memory_versions', ids, ['id', 'resident_id']);
const worldsOfCopies = (next, ids) => rowsBy(next, 'research_copies', { key: 'resident_id', values: ids.filter(isCopy), columns: ['resident_id', 'world_id'] });

async function checkSeats({ rows, next }) {
  const [people, worlds, memories] = await Promise.all([
    rowsById(next, 'residents', pick(rows, 'resident_id'), ['id']), rowsById(next, 'worlds', pick(rows, 'world_id'), ['id']), ownersOf(next, pick(rows, 'memory_version')),
  ]);
  for (const { seat, world_id: world, resident_id: id, memory_version: version } of rows) {
    ensure(isSeatName(seat) && people.has(id) && worlds.has(world) && (!version || memories.has(version)));
    ensure((!version || memories.get(version).resident_id === id) && isStudy(world) === isCopy(id), SAYS.lives);
  }
}

async function checkLives({ rows, next }) {
  const people = await rowsById(next, 'residents', pick(rows, 'resident_id'), ['id', 'status']);
  for (const { resident_id: id, enabled, owner, session, lease_until: until } of rows) {
    ensure(people.has(id) && !isCopy(id) && (!enabled || people.get(id).status === 'active'), SAYS.lives);
    ensure(owner === null && session === null && until === null, SAYS.lives);
  }
}

export const isFromLife = ({ source }) => source?.via === 'life';

async function checkLessons({ rows, next, tally }) {
  const residents = pick(rows, 'resident_id');
  const [people, memories, copies] = await Promise.all([
    rowsById(next, 'residents', residents, ['id']), ownersOf(next, pick(rows, 'version_id')), worldsOfCopies(next, residents),
  ]);
  for (const { resident_id: id, source, flags, version_id: version } of rows) {
    ensure(people.has(id) && isObject(source) && Array.isArray(flags));
    ensure(!isStudy(source?.world_id) || copies.get(id)?.world_id === source.world_id, SAYS.lives);
    ensure(!version || memories.get(version)?.resident_id === id, SAYS.lives);
  }
  tally.lessons += rows.filter(isFromLife).length;
  countEntries(rows, tally);
}

async function checkOrigins({ rows, next }) {
  const people = await rowsById(next, 'residents', pick(rows, 'resident_id'), ['id']);
  ensure(rows.every(({ resident_id: id, profile }) => people.has(id) && !isCopy(id) && isObject(profile)), SAYS.lives);
}

async function checkSnapshots({ rows, next }) {
  const ids = pick(rows, 'resident_id');
  const [people, memories, lives] = await Promise.all([
    rowsById(next, 'residents', ids, ['id']), ownersOf(next, pick(rows, 'memory_version')), rowsBy(next, 'lives', { key: 'resident_id', values: ids, columns: ['resident_id', 'revision'] }),
  ]);
  const prints = await Promise.all(rows.map(({ fingerprint: _, ...data }) => hashOf(data)));
  for (const [index, { fingerprint, ...data }] of rows.entries()) {
    const id = data.resident_id;
    ensure(people.has(id) && !isCopy(id) && memories.get(data.memory_version)?.resident_id === id, SAYS.lives);
    ensure(Array.isArray(data.life?.evidence) && data.life.revision <= (lives.get(id)?.revision ?? 0), SAYS.lives);
    ensure(fingerprint === prints[index], SAYS.lives);
  }
}

// AEON stores the parts of a part before it, so whatever a piece points at is there already.
async function checkPieces({ rows, next }) {
  const ids = await Promise.all(rows.map(({ owner, content }) => idOf(owner, content)));
  ensure(rows.every(({ id }, index) => id === ids[index]), SAYS.given);
  await checkPointers(next, rows.map(({ content }) => content), new Set(ids));
}

async function checkPointers(next, values, known = new Set()) {
  const wanted = pointersIn(values).filter((id) => !known.has(id));
  const found = await rowsById(next, 'pieces', wanted, ['id']);
  ensure(wanted.every((id) => found.has(id)), SAYS.given);
}

async function checkActions({ rows, next, tally }) {
  const lives = await rowsBy(next, 'lives', { key: 'resident_id', values: pick(rows, 'resident_id'), columns: ['resident_id'] });
  ensure(rows.every(({ resident_id: id }) => lives.has(id)), SAYS.lives);
  return recoverWorks(rows, tally).map((row) => next.add('works', row));
}

async function checkTasks({ rows, next }) {
  ensure(rows.every(isTask));
  const seated = rows.filter(({ seat }) => seat);
  const places = [...new Set(pick(seated, 'world_id'))].filter(Boolean);
  const [seats, worlds, memories, copies] = await Promise.all([
    places.length ? next.list('seats', { where: { world_id: { in: places } }, columns: ['world_id', 'seat', 'resident_id'] }) : [],
    rowsById(next, 'worlds', places, ['id', 'name']), ownersOf(next, pick(rows, 'memory_version')), worldsOfCopies(next, pick(rows, 'resident_id').filter(Boolean)),
  ]);
  const people = new Map(seats.map((row) => [`${row.world_id}/${row.seat}`, row.resident_id]));
  for (const { world_id: world, seat, resident_id: id, memory_version: version } of rows) {
    ensure(!seat || people.has(`${world}/${seat}`), worlds.has(world) ? SAYS.world(worlds.get(world).name) : SAYS.lives);
    ensure(!seat || people.get(`${world}/${seat}`) === id, SAYS.lives);
    ensure(!version || memories.get(version)?.resident_id === id, SAYS.lives);
    ensure(!isCopy(id) || !world || copies.get(id)?.world_id === world, SAYS.lives);
  }
  await checkPointers(next, rows.map(({ result }) => result?.given ?? null));
}

const CHECKS = {
  ...READING_CHECKS,
  ...RESEARCH_CHECKS,
  residents: ({ rows }) => ensure(rows.every(({ id, core }) => isPerson(id) && isObject(core))),
  settings: ({ rows }) => ensure(rows.every(({ key, value }) => !['aeon', 'options', 'rules'].includes(key) || isObject(value))),
  alerts: ({ rows }) => ensure(rows.every(({ detail }) => isObject(detail))),
  async memory_versions({ rows }) {
    ensure(rows.every(({ items }) => Array.isArray(items)));
    const hashes = await Promise.all(rows.map(memoryHash));
    ensure(rows.every(({ hash }, index) => hash === hashes[index]), SAYS.lives);
  },
  lives: checkLives,
  worlds: ({ rows }) => rows.forEach((row) => ensure(isWorldRow(row) && isTemplate(row.template), SAYS.world(row.name))),
  research_copies: ({ rows }) => ensure(rows.every((row) => isCopy(row.resident_id) && isStudy(row.world_id) && ['full', 'no_preferences', 'baseline'].includes(row.condition)), SAYS.lives),
  seats: checkSeats,
  lessons: checkLessons,
  origins: checkOrigins,
  snapshots: checkSnapshots,
  pieces: checkPieces,
  events: ({ rows }) => ensure(rows.every(isEvent)),
  tasks: checkTasks,
  life_actions: checkActions,
};

// ---- The way a task goes in ----

// Whether a tidied memory still waits depends on what the resident remembers now. Only files from before that was written
// down leave it open.
async function reviewed(next, tasks) {
  const open = tasks.filter((task) => !('review' in task));
  if (!open.length) return tasks;
  const residents = [...(await rowsById(next, 'residents', pick(open, 'resident_id'), ['id', 'head_version'])).values()];
  const versions = [...(await rowsById(next, 'memory_versions', pick(residents, 'head_version'), ['id', 'resident_id', 'seq'])).values()];
  return withReviews({ residents, memory_versions: versions, tasks });
}

// A task's short line is derived from the result. Sorting JSON fields during export can change the order
// of an action's fields. Keep that spelling only if it describes exactly the same result.
function checkedOutcome({ result, outcome }) {
  const calculated = outcomeOf(result);
  if (!calculated || !outcome || calculated === outcome) return calculated;
  try {
    const written = readOutcome(outcome);
    return sameValue(written, readOutcome(calculated)) ? JSON.stringify(written) : calculated;
  } catch {
    return calculated;
  }
}

// Claimed tasks go back to the queue, because the keys that held them are not in the backup. An answer from before
// pieces holds all the AI was given by itself. Here it gets the short form of the others, except where tidy.mjs still
// looks up which memory a list was made from.
async function settled(folding, task) {
  const row = { ...task, outcome: checkedOutcome(task), ...(task.status === 'claimed' && { status: 'open', claimed_by: null, lease_until: null }) };
  if (!row.result?.packet || row.result.report?.memory_items) return row;
  const { packet, ...result } = row.result;
  return { ...row, result: { ...result, ...await fold(folding, row, packet) } };
}

async function storeTasks(next, tasks) {
  const folding = { pieces: new Map() };
  const rows = [];
  for (const task of await reviewed(next, tasks)) rows.push(await settled(folding, task));
  return [...[...folding.pieces.values()].map((piece) => next.keep('pieces', piece)), ...rows.map((row) => next.add('tasks', row))];
}

// Whatever goes wrong while something is looked at is wrong with what is looked at, unless the storage failed.
export const judged = (next, error, says = SAYS.rows) => (next.failed(error) || error instanceof Unsound ? error : new Unsound(says));

// Resolves to what puts these rows into the second set. Throws Unsound when one of them cannot be right.
export async function takeIn({ table, rows, next, tally }) {
  checkColumns(table, rows);
  let extra;
  try {
    extra = await CHECKS[table]?.({ rows, next, tally });
  } catch (error) {
    throw judged(next, error);
  }
  return table === 'tasks' ? storeTasks(next, rows) : rows.map((row) => next.add(table, row)).concat(extra ?? []);
}
