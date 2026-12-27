// Tasks the way the pages list them: a page of short rows at a time, and numbers that count every task there is.
// Nothing here reads what came back with a task: see outcome.mjs.
import { helpersFor } from './helpers.mjs';
import { HOUR, namesIn, pageStart, rowsById } from './lookup.mjs';
import { readOutcome } from './outcome.mjs';
import { isoTime } from './tx.mjs';

const ROW = [
  'id', 'kind', 'world_id', 'seat', 'resident_id', 'round', 'title', 'status', 'claimed_by', 'done_by', 'done_via', 'done_client', 'done_model',
  'lease_until', 'attempts', 'expiries', 'memory_version', 'created_at', 'updated_at', 'profile_version', 'review', 'outcome',
];
const HIDDEN = ['claimed_by', 'last_key', 'done_via', 'done_client', 'done_model'];
export const UNFINISHED = { in: ['open', 'claimed'] };
const CLOSED = { in: ['skipped', 'cancelled'] };

const PAGE = 50;

// A backup comes back without the connections, so a task can name one that is gone. `label` is null then: the number of
// a key says nothing to a person, and the pages have words for it.
function describeHolder({ claimed_by: id }, keys) {
  if (!id) return null;
  const key = keys.get(id);
  return { key_id: id, label: key?.label ?? null, client: key?.last_client ?? null, model: key?.last_model ?? null };
}

// Tasks from before the way was written down only say who: the id of a key, or the way itself.
const isKey = (doneBy) => doneBy.startsWith('key_');
const wayOf = (doneBy) => (isKey(doneBy) ? 'ai' : doneBy);

function describeAuthor({ done_by: id, done_via: via, done_client: client, done_model: model }, keys) {
  if (!id) return null;
  const key = keys.get(id);
  return { key_id: key?.id ?? null, via: via ?? wayOf(id), label: key?.label ?? (via === 'paste' ? client : null) ?? (isKey(id) ? null : id), client, model };
}

// Works on whole tasks too, for the page of a single one.
export async function describeTasks(store, tasks) {
  const [worlds, residents, keys, people] = await Promise.all([
    rowsById(store, 'worlds', tasks.map(({ world_id: id }) => id), ['id', 'name']),
    rowsById(store, 'residents', tasks.map(({ resident_id: id }) => id), ['id', 'name', 'color']),
    rowsById(store, 'keys', tasks.flatMap(({ claimed_by: holder, done_by: author }) => [holder, author]), ['id', 'label', 'last_client', 'last_model']),
    namesIn(store, tasks.map(({ world_id: world, outcome }) => ({ world, text: outcome }))),
  ]);
  return tasks.map((task) => ({
    ...Object.fromEntries(Object.entries(task).filter(([field]) => !HIDDEN.includes(field))),
    outcome: readOutcome(task.outcome),
    people: people.get(task.world_id) ?? {},
    world_name: worlds.get(task.world_id)?.name ?? null,
    resident_name: residents.get(task.resident_id)?.name ?? null,
    resident_color: residents.get(task.resident_id)?.color ?? null,
    held_by: describeHolder(task, keys),
    done_by: describeAuthor(task, keys),
  }));
}

export async function unfinishedOf(store, worldId) {
  return describeTasks(store, await store.list('tasks', { where: { world_id: worldId, status: UNFINISHED }, columns: ROW }));
}

// Tasks nobody works on any more are in the order they ended, the others in the order they were made. The latest first.
const orderOf = ({ status }) => (['done', CLOSED].includes(status) ? '-updated_at' : '-rowid');

async function readPage(store, where, { from = 0, limit = PAGE }) {
  const total = await store.count('tasks', where);
  const start = pageStart(from, limit, total);
  const rows = total ? await store.list('tasks', { where, order: orderOf(where), limit, offset: start, columns: ROW }) : [];
  return { tasks: await describeTasks(store, rows), total, from: start };
}

const picked = (filters) => Object.fromEntries(Object.entries(filters).filter(([, value]) => value));

// key: the one that handed the task back. status: one of the five, or 'closed' for both kinds nobody handed back.
export const listTasks = ({ store }, { status, world, kind, resident, key }, page) =>
  readPage(store, picked({ status: status === 'closed' ? CLOSED : status, world_id: world, kind, resident_id: resident, done_by: key }), page);

const DAY = 86_400_000;
const RECENT = 14 * DAY;

async function waysOf(store, where) {
  const { null: unknown = 0, ...ways } = Object.fromEntries(await store.countBy('tasks', 'done_via', where));
  if (!unknown) return ways;
  for (const [doneBy, count] of await store.countBy('tasks', 'done_by', { ...where, done_via: null })) ways[wayOf(doneBy)] = (ways[wayOf(doneBy)] ?? 0) + count;
  return ways;
}

async function countTasks(ctx, where) {
  const { store } = ctx;
  const done = { ...where, status: 'done' };
  const waiting = { ...where, status: UNFINISHED };
  const [unfinished, returned, finished, hours, closed] = await Promise.all([
    store.countBy('tasks', 'kind', waiting),
    store.count('tasks', { ...waiting, expiries: { gt: 0 } }),
    waysOf(store, done),
    store.countBy('tasks', 'updated_at', { ...done, updated_at: { gt: isoTime(ctx.now() - RECENT) } }, { first: HOUR }),
    store.count('tasks', { ...where, status: CLOSED }),
  ]);
  return { unfinished: Object.fromEntries(unfinished), returned, finished, hours: Object.fromEntries(hours), closed };
}

// The page of all tasks in one answer: three columns, each with its own place in the list, the numbers above them, and
// who could come for what waits.
export async function taskBoard(ctx, { world, kind }, from) {
  const where = picked({ world_id: world, kind });
  const [stats, ...pages] = await Promise.all([
    countTasks(ctx, where),
    ...['open', 'claimed', 'done'].map((status) => readPage(ctx.store, { ...where, status }, { from: from[status] })),
  ]);
  const [open, claimed, done] = pages;
  return { stats, columns: { open, claimed, done }, helpers: await helpersFor(ctx, open.tasks) };
}
