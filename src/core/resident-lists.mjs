// Residents the way the pages read them: short rows for the lists, and for a single resident the parts of their page,
// each with a request of its own.
import { sameValue } from './canonical.mjs';
import { mustFind } from './errors.mjs';
import { ORIGINALS, isCopy, profileVersion } from './identity.mjs';
import { HOUR, countEach, cut, pageStart, rowsById, tasksPerResident } from './lookup.mjs';
import { memoryFor, withOwnIds } from './memory.mjs';
import { readOutcome } from './outcome.mjs';
import { LATEST_ROUNDS } from './progress.mjs';
import { readOptions } from './settings.mjs';
import { isoTime } from './tx.mjs';
import { templateById } from '../templates/index.mjs';
import { outcomeOf } from '../../public/js/activity.mjs';

const DAY = 86_400_000;
const DAYS = 14;
const ROW = ['id', 'name', 'persona', 'color', 'status', 'auto_approve', 'demo', 'head_version', 'created_at'];
const LONGEST = 120;
const NAMED_WORLDS = 2;
const PAGE = 50;
const LATEST_SIZES = 200;
const SHOWN_CHANGES = 3;

// The first of the days to count, as the page that asks sees its days. Without it: the last days by the clock of the world.
const firstDay = (ctx, since) => Date.parse(since) || (Math.floor(ctx.now() / DAY) - DAYS + 1) * DAY;

const doneSince = (first) => ({ status: 'done', updated_at: { gt: isoTime(first - 1) } });

// { hour: count } to one count for each of the days, the oldest first
function perDay(hours, first) {
  const days = Array.from({ length: DAYS }, () => 0);
  for (const [hour, count] of hours ?? []) {
    const day = Math.floor((Date.parse(`${hour}:00:00Z`) - first) / DAY);
    if (day in days) days[day] += count;
  }
  return days;
}

const LESSON_STATES = ['pending', 'approved', 'rejected'];

// For a place where somebody is picked.
export const nameResidents = async ({ store }) => ({ residents: await store.list('residents', { where: { id: ORIGINALS }, columns: ['id', 'name', 'color', 'status'] }) });

// since: the moment the first of fourteen days begins for whoever looks.
export async function listResidents(ctx, { since } = {}) {
  const { store } = ctx;
  const first = firstDay(ctx, since);
  const rows = await store.list('residents', { where: { id: ORIGINALS }, columns: ROW });
  const [{ memory_limit: limit }, memories, pending, tasks, hours, seats, lessons] = await Promise.all([
    readOptions(store),
    rowsById(store, 'memory_versions', rows.map(({ head_version: head }) => head), ['id', 'seq', 'size']),
    store.countBy('lessons', 'resident_id', { status: 'pending' }),
    tasksPerResident(store),
    store.countBy('tasks', 'updated_at', doneSince(first), { first: HOUR, per: 'resident_id' }),
    store.list('seats', { where: { resident_id: ORIGINALS }, order: '-rowid', columns: ['resident_id', 'world_id'] }),
    countEach(store, 'lessons', 'status', LESSON_STATES, { resident_id: ORIGINALS }),
  ]);
  const places = Map.groupBy(seats, (seat) => seat.resident_id);
  const latest = (id) => (places.get(id) ?? []).slice(0, NAMED_WORLDS).map(({ world_id: world }) => world);
  const worlds = await rowsById(store, 'worlds', rows.flatMap(({ id }) => latest(id)), ['id', 'name']);
  const residents = rows.map(({ head_version: head, persona, ...resident }) => ({
    ...resident, persona: cut(persona, LONGEST),
    memory_count: memories.get(head).size, memory_seq: memories.get(head).seq, memory_limit: limit,
    pending_lessons: pending.get(resident.id) ?? 0, tasks_done: tasks.get(resident.id)?.get('done') ?? 0, days: perDay(hours.get(resident.id), first),
    worlds: { total: places.get(resident.id)?.length ?? 0, latest: latest(resident.id).map((id) => worlds.get(id).name) },
  }));
  return { residents, lessons };
}

export async function residentDetail(ctx, id, { since } = {}) {
  const { store } = ctx;
  const resident = mustFind(await store.get('residents', { id }), 'resident');
  const first = firstDay(ctx, since);
  const [version, research, memory, { memory_limit: limit }, versions, lessons, done, hours, seats] = await Promise.all([
    profileVersion(resident),
    isCopy(id) ? store.get('research_copies', { resident_id: id }) : null,
    memoryFor(store, id, resident.head_version),
    readOptions(store),
    store.count('memory_versions', { resident_id: id }),
    countEach(store, 'lessons', 'status', LESSON_STATES, { resident_id: id }),
    store.count('tasks', { resident_id: id, status: 'done' }),
    store.countBy('tasks', 'updated_at', { resident_id: id, ...doneSince(first) }, { first: HOUR }),
    store.list('seats', { where: { resident_id: id }, order: '-rowid', columns: ['world_id'] }),
  ]);
  const joined = seats.map(({ world_id: world }) => world);
  const worlds = await rowsById(store, 'worlds', [...joined, ...memory.items.map(({ source }) => source?.world_id)], ['id', 'name', 'status', 'round']);
  return {
    resident, profile_version: version, ...(research && { research }), memory, memory_limit: limit,
    counts: { versions, lessons, tasks_done: done }, days: perDay(hours, first),
    worlds: joined.map((id) => worlds.get(id)),
    // Every world the page mentions, also the ones that only a memory comes from.
    world_names: Object.fromEntries([...worlds.values()].map(({ id: world, name }) => [world, name])),
  };
}

// ---- Every version of the memory ----

const FIELDS = ['text', 'kind', 'importance'];
const readsTheSame = (left, right) => FIELDS.every((field) => sameValue(left[field], right[field]));

// What a version added, reworded and dropped compared with the one before it. `before` is the text it had, where that is
// what changed. `id` names one that was dropped, so it can be put back.
function compare(items, earlier) {
  const before = new Map(earlier.map((item) => [item.id, item]));
  const kept = new Set(items.map(({ id }) => id));
  const touched = items.flatMap((item) => {
    const old = before.get(item.id);
    if (!old) return [{ kind: 'added', text: item.text }];
    if (readsTheSame(old, item)) return [];
    return [{ kind: 'changed', text: item.text, before: old.text === item.text ? null : old.text }];
  });
  return [...touched, ...earlier.filter(({ id }) => !kept.has(id)).map(({ id, text }) => ({ kind: 'removed', text, id }))];
}

// The newest first. sizes: how many memories each of the latest versions holds, from old to new.
export async function listVersions({ store }, id, { from = 0, limit = PAGE }) {
  const where = { resident_id: mustFind(await store.get('residents', { id }), 'resident').id };
  const total = await store.count('memory_versions', where);
  const start = pageStart(from, limit, total);
  const [rows, sizes] = await Promise.all([
    store.list('memory_versions', { where, order: '-seq', offset: start, limit: limit + 1, columns: ['id', 'seq', 'parent_id', 'reason', 'note', 'created_at', 'items'] }),
    store.list('memory_versions', { where, order: '-seq', limit: LATEST_SIZES, columns: ['size'] }),
  ]);
  const versions = rows.slice(0, limit).map(({ items, ...version }, index) => {
    const changes = rows[index + 1] ? compare(withOwnIds(items), withOwnIds(rows[index + 1].items)) : null;
    return { ...version, size: items.length, changes: changes && { total: changes.length, first: changes.slice(0, SHOWN_CHANGES) } };
  });
  return { versions, total, from: start, sizes: sizes.map(({ size }) => size).toReversed() };
}

// ---- What they did in each world ----

const roundOf = ({ round, status, outcome }) => [round, outcomeOf({ forced: status === 'skipped', action: readOutcome(outcome)?.action })];

// rounds: [round, 'acted' | 'passed' | 'skipped'], the latest ones, from old to new
export async function residentWorlds({ store }, id) {
  mustFind(await store.get('residents', { id }), 'resident');
  const seats = await store.list('seats', { where: { resident_id: id }, order: '-rowid', columns: ['world_id'] });
  const [worlds, turns, done] = await Promise.all([
    rowsById(store, 'worlds', seats.map(({ world_id: world }) => world), ['id', 'name', 'template', 'status', 'round']),
    store.list('tasks', {
      where: { resident_id: id, kind: 'turn', status: { in: ['done', 'skipped'] } }, per: 'world_id', order: '-round', limit: LATEST_ROUNDS,
      columns: ['world_id', 'round', 'status', 'outcome'],
    }),
    store.countBy('tasks', 'world_id', { resident_id: id, status: 'done' }),
  ]);
  const own = Map.groupBy(turns, (task) => task.world_id);
  return {
    worlds: seats.map(({ world_id: id }) => {
      const { template, ...world } = worlds.get(id);
      return { ...world, template_mode: templateById(template).meta.mode, tasks_done: done.get(id) ?? 0, rounds: (own.get(id) ?? []).map(roundOf).toReversed() };
    }),
  };
}
