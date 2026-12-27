// The lists of people in a backup, and the studies made from them. A deleted list need not exist to authenticate a world
// created from it: the log is replayed, removals included. Only digests survive in the activity log.
import { checkAudiences } from './backup-research.mjs';
import { SAYS, ensure } from './backup-says.mjs';
import { hashOf, sameValue } from './canonical.mjs';
import { readProfile, sourceKind } from './eras.mjs';
import { profileOf } from './identity.mjs';
import { rowsById } from './lookup.mjs';
import { AEON_LOG } from './tx.mjs';
import { TABLES } from '../store/schema.mjs';

export const ERA_KINDS = ['era_created', 'era_renamed', 'era_imported', 'era_extracted', 'era_deleted'];
const PAGE = 500;
const COPIES = 100;

const valid = (condition) => ensure(condition, SAYS.lives);

const REPLAY = {
  era_renamed: (era, sources, { name }) => { era.name = name; },
  era_imported(era, sources, { id, hashes }) {
    for (const [member, digest] of hashes) {
      valid(sourceKind(member) === era.kind && !sources.has(member));
      sources.set(member, id);
      era.members.set(member, digest);
      era.serial++;
    }
  },
  era_extracted: (era, sources, { ids }) => ids.forEach((member) => valid(era.members.delete(member))),
};

function replay(eras, sources, { kind, data }) {
  const { id, version } = data;
  const era = eras.get(id);
  if (kind === 'era_created') {
    valid(!era && id.startsWith('era_') && version === 1 && ['profiles', 'blank'].includes(data.kind));
    eras.set(id, { ...data, members: new Map() });
  } else if (kind === 'era_deleted') {
    valid(data.count === era.members.size);
    eras.delete(id);
  } else {
    valid(version === ++era.version);
    REPLAY[kind](era, sources, data);
  }
}

// eras: every list the way the log leaves it. sources: where everybody who was ever on one came from.
async function readLibraries(next, memo) {
  if (!memo.has('libraries')) {
    const [eras, sources] = [new Map(), new Map()];
    const log = await next.list('events', { where: { world_id: AEON_LOG, kind: { in: ERA_KINDS } }, order: 'seq', columns: ['kind', 'data'] });
    for (const event of log) replay(eras, sources, event);
    memo.set('libraries', { eras, sources });
  }
  return memo.get('libraries');
}

const membersOf = (eras, kind) => [...eras.values()].filter((era) => era.kind === kind).reduce((sum, { members }) => sum + members.size, 0);

async function checkLists(next, eras) {
  const rows = await next.list('eras');
  valid(rows.length === eras.size);
  for (const row of rows) {
    const { members: _, ...known } = eras.get(row.id);
    valid(sameValue(known, row) && row.name !== '紀元一');
  }
}

// One step for the profiles and one for the blank seats.
const checkMembers = (table, kind) => async ({ next, at, memo, most }) => {
  const { eras } = await readLibraries(next, memo);
  if (!at) {
    await checkLists(next, eras);
    valid(membersOf(eras, kind) === await next.count(table));
  }
  const rows = await next.list(table, { where: { rowid: { gt: at ?? 0 } }, columns: ['rowid', ...Object.keys(TABLES[table])], limit: Math.min(PAGE, most) });
  for (const { rowid: _, ...row } of rows) {
    const era = eras.get(row.era_id);
    valid(era?.kind === kind && era.members.get(row.id) === await hashOf(row));
    valid(row.ordinal >= 1 && row.ordinal <= era.serial);
    if (kind === 'profiles') readProfile({ name: row.name, persona: row.persona, core: row.core });
  }
  return { at: rows.at(-1)?.rowid ?? null, rows: rows.length };
};

// ---- Studies ----

// Three copies of the same sample, each under another condition, and everything else the same.
async function checkTrios(next, copies) {
  const ids = [...new Set(copies.map(({ comparison_id: id }) => id))].filter((id) => id !== null);
  if (!ids.length) return;
  const members = await next.list('research_copies', { where: { comparison_id: { in: ids } } });
  const worlds = await rowsById(next, 'worlds', members.map(({ world_id: id }) => id), ['id', 'template', 'freeze_memory', 'seed', 'config', 'guidelines', 'purpose']);
  for (const [id, trio] of Map.groupBy(members, (copy) => copy.comparison_id)) {
    valid(id.startsWith('study_') && trio.length === 3 && new Set(trio.map((row) => row.condition)).size === 3);
    const first = worlds.get(trio[0].world_id);
    for (const copy of trio) {
      const world = worlds.get(copy.world_id);
      valid(!copy.learning && copy.snapshot_id === trio[0].snapshot_id);
      valid(world.template === 'procurement' && world.freeze_memory && world.seed === first.seed);
      valid(sameValue(world.config, first.config) && world.guidelines === first.guidelines && world.purpose === first.purpose);
    }
  }
}

// created: what the log says about the beginning of the world the copy lives in.
function checkPlace(copy, seats, created) {
  valid(seats.length > 0);
  for (const row of seats) {
    const { resident_id: id, sample } = created.seats.find(({ seat }) => seat === row.seat);
    valid(copy.world_id === row.world_id && id === copy.resident_id && sample === copy.snapshot_id);
  }
  const { condition, learning, comparison_id } = copy;
  const { corpus_id, corpus_hash, exposed, ...research } = created.settings.research;
  valid(sameValue(research, { condition, learning, ...(comparison_id && { comparison_id }) }));
}

// A copy is of a resident at the moment of a sample, or of somebody on a list.
async function checkSource(copy, { person, sample, sources, created }) {
  const seat = created.seats.find(({ resident_id: id }) => id === copy.resident_id);
  if (!sources.has(copy.source_id)) {
    valid(!seat.era && sourceKind(copy.source_id) === 'living');
    valid(sample.resident_id === copy.source_id && sameValue(profileOf(person), sample.profile));
    return;
  }
  valid(copy.snapshot_id === sources.get(copy.source_id) && !copy.comparison_id);
  valid(seat.era && seat.source_hash === await hashOf({ source_id: copy.source_id, profile: profileOf(person) }));
}

async function checkStudies({ next, at, memo, most }) {
  const copies = await next.list('research_copies', { where: { rowid: { gt: at ?? 0 } }, columns: ['rowid', ...Object.keys(TABLES.research_copies)], limit: Math.min(COPIES, most) });
  if (!copies.length) return { at: null, rows: 0 };
  const [ids, places] = ['resident_id', 'world_id'].map((column) => copies.map((copy) => copy[column]));
  const [people, samples, seats, begun, { sources }] = await Promise.all([
    rowsById(next, 'residents', ids), rowsById(next, 'snapshots', copies.map(({ snapshot_id: id }) => id), ['id', 'resident_id', 'profile']),
    next.list('seats', { where: { resident_id: { in: ids } } }), next.list('events', { where: { world_id: { in: places }, seq: 1 }, columns: ['world_id', 'data'] }), readLibraries(next, memo),
  ]);
  const created = new Map(begun.map(({ world_id: id, data }) => [id, data]));
  await checkAudiences(next, [...created.values()]);
  const seatsOf = Map.groupBy(seats, ({ resident_id: id }) => id);
  for (const copy of copies) {
    const about = { person: people.get(copy.resident_id), sample: samples.get(copy.snapshot_id), sources, created: created.get(copy.world_id) };
    checkPlace(copy, seatsOf.get(copy.resident_id) ?? [], about.created);
    await checkSource(copy, about);
  }
  await checkTrios(next, copies);
  return { at: copies.at(-1).rowid, rows: copies.length };
}

export const LIBRARY_STEPS = [checkMembers('cast_profiles', 'profiles'), checkMembers('blank_seats', 'blank'), checkStudies];
