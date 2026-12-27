// What a backup has to fulfil as a whole: everybody has the memory they point at, every log is one unbroken chain, every
// world is the one its log tells about. A world that does not hold together would answer every later export or settlement
// with an error.
//
// All of it is in the second set of tables by now and may be larger than what fits into memory. So each check takes a few
// rows at a time: it is called with the place where it stopped, and answers with the next one, or null at the end.
//   step({ next, at, tally, memo, most }) -> { at, rows: how many it looked at, ops: what it put right }
// tally outlives the request, memo does not. most: more rows than this do not fit into the request.
import { LIBRARY_STEPS, ERA_KINDS } from './era-backup.mjs';
import { followReadings } from './backup-reading.mjs';
import { checkSampleSources, followExperiments } from './backup-research.mjs';
import { ANSWERED, judged } from './backup-rows.mjs';
import { SAYS, Unsound, ensure } from './backup-says.mjs';
import { hashOf, sameValue } from './canonical.mjs';
import { isCopy } from './identity.mjs';
import { isObject } from './input.mjs';
import { LIFE_KINDS, checkLives } from './life-backup.mjs';
import { rowsBy, rowsById } from './lookup.mjs';
import { DISTRICT_KIND, isDistrictLimit, savedDistrictLimit } from './parallelism.mjs';
import { progressAfter } from './progress.mjs';
import { brokenEvent, recordedLimits } from './record.mjs';
import { AEON_LOG } from './tx.mjs';
import { templateById } from '../templates/index.mjs';
import { isSeatName } from '../templates/shape.mjs';
import { hasFields, isListOf, isText } from '../templates/soundness.mjs';

const PAGE = 500;
const PEOPLE = 50; // with all their memories

// ---- Residents and their memories ----

function checkChain({ id, head_version: head }, versions) {
  let previous = { id: null, seq: 0 };
  for (const version of versions.sort((left, right) => left.seq - right.seq)) {
    ensure(version.parent_id === previous.id && version.seq === previous.seq + 1, SAYS.lives);
    previous = version;
  }
  ensure(previous.id === head && isText(id));
}

async function checkPeople({ next, at, tally, most }) {
  const people = await next.list('residents', { where: { rowid: { gt: at ?? 0 } }, columns: ['rowid', 'id', 'head_version'], limit: Math.min(PEOPLE, most) });
  if (!people.length) {
    const [versions, copies] = await Promise.all([next.count('memory_versions'), next.count('research_copies')]);
    ensure(versions === tally.versions && copies === tally.copies, SAYS.lives);
    return { at: null, rows: 0 };
  }
  const ids = people.map(({ id }) => id);
  const [versions, copies] = await Promise.all([
    next.list('memory_versions', { where: { resident_id: { in: ids } }, columns: ['id', 'resident_id', 'seq', 'parent_id'] }),
    rowsBy(next, 'research_copies', { key: 'resident_id', values: ids, columns: ['resident_id'] }),
  ]);
  const byOwner = Map.groupBy(versions, ({ resident_id: id }) => id);
  for (const person of people) {
    checkChain(person, byOwner.get(person.id) ?? []);
    ensure(isCopy(person.id) === copies.has(person.id), SAYS.lives);
  }
  tally.versions += versions.length;
  tally.copies += copies.size;
  return { at: people.at(-1).rowid, rows: people.length };
}

// ---- The log of AEON itself ----

// The first state of each resident is kept, and an entry says which one it was. Of somebody who is gone only the entry is left.
async function followOrigins({ next, tally }, events) {
  const told = events.filter(({ data }) => data.origin_hash && !isCopy(data.resident_id));
  const ids = told.map(({ data }) => data.resident_id);
  const [people, origins] = await Promise.all([rowsById(next, 'residents', ids, ['id']), rowsBy(next, 'origins', { key: 'resident_id', values: ids })]);
  for (const { data: { resident_id: id, origin_hash: print } } of told.filter(({ data }) => people.has(data.resident_id))) {
    ensure(origins.has(id) && await hashOf(origins.get(id)) === print, SAYS.lives);
    tally.origins += 1;
  }
}

async function followSamples({ next, tally }, events) {
  const told = events.filter(({ kind }) => kind === 'research_sampled');
  const samples = await rowsById(next, 'snapshots', told.map(({ data }) => data.snapshot_id), ['id', 'fingerprint', 'resident_id', 'life']);
  ensure(told.every(({ data }) => samples.get(data.snapshot_id)?.fingerprint === data.fingerprint), SAYS.lives);
  await checkSampleSources(next, [...samples.values()]);
  tally.samples += told.length;
}

function followDistrict(tally, events) {
  for (const { data, actor } of events.filter(({ kind }) => kind === DISTRICT_KIND)) {
    ensure(isDistrictLimit(data.parallelism, actor), SAYS.district);
    tally.district = data.parallelism;
  }
}

const isKnownKind = ({ kind }) => (!kind.startsWith('era_') || ERA_KINDS.includes(kind)) && (!kind.startsWith('life_') || LIFE_KINDS.includes(kind));

async function checkLog({ next, at, tally, most }) {
  const limit = Math.min(PAGE, most);
  const events = await next.list('events', { where: { world_id: AEON_LOG, seq: { gt: at?.seq ?? 0 } }, order: 'seq', limit });
  ensure(await brokenEvent(events, at ?? undefined) === null, SAYS.log);
  ensure(events.every(isKnownKind), SAYS.lives);
  await followOrigins({ next, tally }, events);
  await followSamples({ next, tally }, events);
  await followReadings(next, tally, events);
  await followExperiments(next, tally, events);
  followDistrict(tally, events);
  tally.events += events.length;
  tally.steps += events.filter(({ kind }) => LIFE_KINDS.includes(kind)).length;
  tally.proposed += events.filter(({ kind, data }) => kind === 'lesson_proposed' && data.via === 'life').length;
  if (events.length === limit) return { at: { seq: events.at(-1).seq, hash: events.at(-1).hash }, rows: events.length };

  const [origins, samples, corpora, experiments] = await Promise.all(['origins', 'snapshots', 'corpora', 'experiments'].map((table) => next.count(table)));
  ensure(origins === tally.origins && samples === tally.samples && tally.lessons === tally.proposed, SAYS.lives);
  ensure(corpora === tally.corpora && experiments === tally.experiments, SAYS.log);
  ensure(tally.books === 0 && tally.archives === 0 && tally.pages === 0 && tally.promoted === 0, SAYS.log);
  ensure(tally.works === 0 && tally.entries === 0, SAYS.lives);
  ensure(sameValue(await savedDistrictLimit(next), tally.district), SAYS.district);
  return { at: null, rows: events.length };
}

// ---- Every world and its log ----

const isCreation = hasFields({ settings: isObject, limits: isObject, seats: isListOf(hasFields({ seat: isSeatName, resident_id: isText })) });

function checkStart(world, names, [created]) {
  const { min, max } = templateById(world.template).meta.seats;
  ensure(names.length >= min && names.length <= max);
  ensure(created?.kind === 'world_created' && isCreation(created.data));
  ensure(created.data.seats.length === names.length && created.data.seats.every(({ seat }) => names.includes(seat)));
}

// Answers of a round that is not settled yet are applied later, so they must be legal now.
async function areAnswersLegal(next, world, template) {
  if (template.meta.mode === 'episode' || world.round_status === 'idle') return true;
  const tasks = await next.list('tasks', { where: { world_id: world.id, round: world.round, kind: 'turn', status: { in: ANSWERED } }, columns: ['seat', 'result'] });
  return tasks.every(({ seat, result }) => template.check(world.state, seat, result.action) === null);
}

async function checkEnd(next, id, { names, limits, progress }) {
  const world = await next.get('worlds', { id });
  const template = templateById(world.template);
  ensure(sameValue(world.limits, limits) && template.isState(world.state, names) && await areAnswersLegal(next, world, template));
  // Kept only to be quick, so it is worked out again and never taken from the file.
  return (world.progress ?? null) === progress ? [] : [next.change('worlds', { id }, { progress })];
}

async function followWorld(next, world, log, limit) {
  const [events, seats] = await Promise.all([
    next.list('events', { where: { world_id: world.id, seq: { gt: log?.seq ?? 0 } }, order: 'seq', limit }),
    next.list('seats', { where: { world_id: world.id }, columns: ['seat'] }),
  ]);
  ensure(await brokenEvent(events, log ?? undefined) === null, SAYS.log);
  const names = seats.map(({ seat }) => seat);
  if (!log) checkStart(world, names, events);
  ensure(events.every(({ data, kind }) => (data.seat == null || names.includes(data.seat)) && kind !== DISTRICT_KIND));
  const limits = recordedLimits(log ? [{ data: { limits: log.limits } }, ...events] : events);
  const progress = progressAfter(log?.progress ?? null, events);
  if (events.length === limit) return { rows: limit, log: { seq: events.at(-1).seq, hash: events.at(-1).hash, limits, progress } };
  return { rows: events.length, log: null, ops: await checkEnd(next, world.id, { names, limits, progress }) };
}

async function checkWorlds({ next, at, tally, most }) {
  const [world] = await next.list('worlds', { where: { rowid: { gt: at?.after ?? 0 } }, columns: ['rowid', 'id', 'name', 'template'], limit: 1 });
  if (!world) {
    ensure(await next.count('events') === tally.events, SAYS.log);
    return { at: null, rows: 0 };
  }
  try {
    const { rows, log, ops } = await followWorld(next, world, at?.log ?? null, Math.min(PAGE, most));
    tally.events += rows;
    return { at: log ? { after: at?.after ?? 0, log } : { after: world.rowid }, rows, ops };
  } catch (error) {
    // A state so odd that looking at it fails counts as well. Only a broken log has words of its own.
    if (next.failed(error) || error.message === SAYS.log) throw error;
    throw new Unsound(SAYS.world(world.name));
  }
}

const STEPS = [checkPeople, checkLog, checkWorlds, checkLives, ...LIBRARY_STEPS];

// How much there is to look at, for somebody who watches it.
export async function amountOf(next) {
  const amounts = await Promise.all(['residents', 'events', 'lives', 'life_actions', 'life_actions', 'cast_profiles', 'blank_seats', 'research_copies'].map((table) => next.count(table)));
  return amounts.reduce((sum, amount) => sum + amount, 1);
}

export const startCheck = () => ({
  step: 0, at: null, tally: {
    versions: 0, copies: 0, origins: 0, samples: 0, events: 0, steps: 0, lessons: 0, proposed: 0, district: null,
    books: 0, archives: 0, pages: 0, promoted: 0, works: 0, entries: 0, corpora: 0, experiments: 0,
  },
});

// Goes on with a check for about `most` rows. Changes `check`, and resolves to how many rows it looked at and what it put
// right. check.step is null once all is well. Throws Unsound.
const LEAST = 50; // Asking takes a while too, however little there is.

export async function goOnChecking(next, check, most) {
  const memo = new Map();
  const ops = [];
  let looked = 0;
  for (let work = 0; work < most && check.step !== null;) {
    let done;
    try {
      done = await STEPS[check.step]({ next, at: check.at, tally: check.tally, memo, most });
    } catch (error) {
      throw judged(next, error, SAYS.lives);
    }
    looked += done.rows;
    work += Math.max(LEAST, done.rows);
    ops.push(...done.ops ?? []);
    check.at = done.at;
    if (done.at === null) check.step = check.step + 1 < STEPS.length ? check.step + 1 : null;
  }
  return { looked, ops };
}
