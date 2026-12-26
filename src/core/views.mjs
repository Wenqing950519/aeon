// Read models for the admin API. Every row that points at a resident or a world carries its name.
import { hashOf } from './canonical.mjs';
import { describeAeon } from './aeon.mjs';
import { mustFind } from './errors.mjs';
import { keyStatus } from './keys.mjs';
import { buildPacket } from './packet.mjs';
import { currentMemories, memoryFor } from './memory.mjs';
import { readOptions } from './settings.mjs';
import { bringsTidyMemory } from './tasks.mjs';
import { AEON_LOG } from './tx.mjs';
import { TABLES } from '../store/schema.mjs';
import { templateById } from '../templates/index.mjs';

const byId = (rows) => new Map(rows.map((row) => [row.id, row]));

// Everything about a world except its state, which is large and never leaves through a list.
const WORLD_COLUMNS = Object.keys(TABLES.worlds).filter((column) => column !== 'state');
const KEY_COLUMNS = ['id', 'label', 'last_client', 'last_model', 'expires_at', 'revoked_at'];

// `people` holds, for each world, { code: { resident_id, name } }, so that a short code such as
// "s02" inside an action can always be shown as a name.
async function directory(store) {
  const [residentRows, seats, worldRows, keyRows] = await Promise.all([
    store.list('residents'), store.list('seats', { order: 'seat' }),
    store.list('worlds', { columns: WORLD_COLUMNS, order: '-rowid' }), store.list('keys', { columns: KEY_COLUMNS }),
  ]);
  const residents = byId(residentRows);
  const people = new Map();
  for (const { world_id: worldId, seat, resident_id: id } of seats) {
    if (!people.has(worldId)) people.set(worldId, {});
    people.get(worldId)[seat] = { resident_id: id, name: residents.get(id).name };
  }
  return { residents, people, worlds: byId(worldRows), keys: byId(keyRows) };
}

const nameIn = (rows, id) => (id ? rows.get(id)?.name ?? null : null);

function describeHolder({ claimed_by: id }, keys) {
  if (!id) return null;
  const key = keys.get(id);
  return { key_id: id, label: key?.label ?? id, client: key?.last_client ?? null, model: key?.last_model ?? null };
}

function describeAuthor({ done_by: id, done_via: via, done_client: client, done_model: model }, keys) {
  if (!id) return null;
  const key = keys.get(id);
  return { key_id: key?.id ?? null, via: via ?? (key ? 'ai' : id), label: key?.label ?? (via === 'paste' ? client : null) ?? id, client, model };
}

const HIDDEN = ['claimed_by', 'last_key', 'done_via', 'done_client', 'done_model'];

// The stored packet is large, so only the page of a single task gets it.
function describeTask(task, { residents, people, worlds, keys }) {
  const rest = Object.fromEntries(Object.entries(task).filter(([field]) => !HIDDEN.includes(field)));
  const result = task.result && Object.fromEntries(Object.entries(task.result).filter(([field]) => field !== 'packet'));
  return {
    ...rest,
    result,
    people: people.get(task.world_id) ?? {},
    world_name: nameIn(worlds, task.world_id),
    resident_name: nameIn(residents, task.resident_id),
    held_by: describeHolder(task, keys),
    done_by: describeAuthor(task, keys),
  };
}

// Each row brings its packet along from the database, so this is the heaviest list there is.
const MAX_TASKS = 200;

export async function listTasks(ctx, { status, world, kind }) {
  const where = Object.fromEntries(Object.entries({ status, world_id: world, kind }).filter(([, value]) => value));
  const tasks = await ctx.store.list('tasks', { where, order: '-rowid', limit: MAX_TASKS });
  const names = await directory(ctx.store);
  return { tasks: tasks.map((task) => describeTask(task, names)) };
}

export async function taskDetail(ctx, id) {
  const task = mustFind(await ctx.store.get('tasks', { id }), 'task');
  // Waiting: what an AI would receive now. Finished: what it was given when it decided.
  const packet = ['open', 'claimed'].includes(task.status) ? await buildPacket(ctx.store, task) : task.result?.packet ?? null;
  return { task: describeTask(task, await directory(ctx.store)), packet };
}

// Tasks and alerts that are still open, read once for however many worlds are described.
const openWork = async (store) => ({
  tasks: await store.list('tasks', { where: { status: { in: ['open', 'claimed'] } }, columns: ['world_id'] }),
  alerts: await store.list('alerts', { where: { status: 'open' }, columns: ['world_id'] }),
});

function describeWorld(world, { people }, open) {
  const rest = { ...world };
  delete rest.state;
  const amount = (rows) => rows.filter((row) => row.world_id === world.id).length;
  const seated = people.get(world.id) ?? {};
  const { meta } = templateById(world.template);
  return {
    ...rest,
    template_name: meta.name,
    template_mode: meta.mode,
    people: seated,
    waiting: amount(open.tasks),
    residents: Object.keys(seated).length,
    open_alerts: amount(open.alerts),
  };
}

async function describeWorlds(store, names) {
  const open = await openWork(store);
  return [...names.worlds.values()].map((world) => describeWorld(world, names, open));
}

export const listWorlds = async ({ store }) => ({ worlds: await describeWorlds(store, await directory(store)) });

const SEAT_STATUS = { open: 'waiting', claimed: 'working', done: 'submitted', skipped: 'skipped', cancelled: 'cancelled' };

async function describePeople(store, world) {
  const tasks = await store.list('tasks', { where: { world_id: world.id, kind: 'turn', round: world.round } });
  const people = [];
  for (const { seat, resident_id: residentId, memory_version: pinned } of await store.list('seats', { where: { world_id: world.id }, order: 'seat' })) {
    const { name, color, status } = await store.get('residents', { id: residentId });
    const task = tasks.find((row) => row.seat === seat);
    const memory = await memoryFor(store, residentId, pinned);
    people.push({
      seat, resident_id: residentId, name, color, resident_status: status,
      round_status: task ? SEAT_STATUS[task.status] : 'resting',
      task_id: task?.id ?? null, steps: task?.result?.steps?.length ?? null,
      memory: { version_id: memory.id, number: memory.seq, items: memory.items.length, frozen: Boolean(pinned) },
    });
  }
  return people;
}

// Who ruled each round; `same_key_as_residents` means that key had also decided for a resident.
async function listRulings(store, id) {
  const events = await store.list('events', { where: { world_id: id, kind: 'ruling' }, order: 'seq' });
  return events.map(({ round, data }) => ({ round, via: data.via, client: data.client, model: data.model, same_key_as_residents: data.same_key_as_residents }));
}

export async function worldDetail(ctx, id) {
  const { store } = ctx;
  const world = mustFind(await store.get('worlds', { id }), 'world');
  const people = await describePeople(store, world);
  const names = Object.fromEntries(people.map(({ seat, name }) => [seat, name]));
  const tasks = await store.list('tasks', { where: { world_id: id, status: { in: ['open', 'claimed'] } } });
  const lookup = await directory(store);
  const decisions = (await store.list('events', { where: { world_id: id, kind: 'decision' }, order: 'seq' })).map(({ round, data }) => ({ round, action: data.action }));
  return {
    world: { ...describeWorld(world, lookup, await openWork(store)), state_hash: await hashOf(world.state) },
    people,
    tasks: tasks.map((task) => describeTask(task, lookup)),
    rulings: await listRulings(store, id),
    board: templateById(world.template).board(world.state, names, decisions),
  };
}

function describeEvent(event, { residents, people, worlds, keys }) {
  const { resident_id: residentId } = event.data;
  const to = event.data.action?.to;
  return {
    ...event,
    to_name: (to && people.get(event.world_id)?.[to]?.name) ?? null,
    world_name: nameIn(worlds, event.world_id),
    resident_name: nameIn(residents, residentId),
    actor_label: event.actor.kind === 'key' ? keys.get(event.actor.id)?.label ?? null : null,
  };
}

// `people` maps the short codes inside actions ("to": "s02") to names.
export async function listEvents(ctx, id, { after, limit }) {
  const { store } = ctx;
  const names = await directory(store);
  if (id !== AEON_LOG) mustFind(names.worlds.get(id), 'world');
  // One more than asked for shows whether there is a next page, without counting the rest of the log.
  const found = await store.list('events', { where: { world_id: id, seq: { gt: after } }, order: 'seq', limit: limit + 1 });
  const events = found.slice(0, limit);
  const lastSeq = events.at(-1)?.seq ?? after;
  return {
    events: events.map((event) => describeEvent(event, names)),
    people: names.people.get(id) ?? {},
    last_seq: lastSeq,
    has_more: found.length > limit,
  };
}

const notice = (kind, severity, target, text) => ({ kind, severity, target_type: target.type, target_id: target.id, text });

const LEVEL_ORDER = { critical: 0, warn: 1, info: 2 };

const WORLD_NOTICES = [
  [({ status }) => status === 'draft', 'world_draft', 'info', (name) => `「${name}」還沒開始。`],
  [({ status }) => status === 'paused', 'world_paused', 'warn', (name) => `「${name}」已暫停。`],
  [({ status }) => status === 'limit_reached', 'world_limit', 'info', (name) => `「${name}」的回合數用完了，可以加回合或結束。`],
  [(world) => world.status === 'running' && world.round_status === 'ready', 'world_ready', 'warn', (name) => `「${name}」大家都交了，等你結算。`],
  [(world) => world.status === 'running' && world.round_status === 'hosting', 'world_host', 'warn', (name) => `「${name}」在等主持人決定結果。`],
  [(world) => world.status === 'running' && world.round_status === 'idle', 'world_idle', 'warn', (name) => `「${name}」停在兩回合之間，等你開下一回合。`],
];

// Tidied lists nobody has dealt with: the resident's memory is still the one the task started from.
// Only the newest finished assignments are looked at, so a long history does not slow the overview.
const MAX_TIDY = 50;

async function tidyNotices(store, residents) {
  const list = [];
  for (const task of (await store.list('tasks', { where: { kind: 'assignment', status: 'done' }, order: '-rowid', limit: MAX_TIDY })).filter(bringsTidyMemory)) {
    const { id, name, status } = residents.get(task.resident_id);
    const head = await memoryFor(store, id);
    const basis = task.result.packet?.you.memory.number;
    const isCurrent = basis ? head.seq === basis : head.created_at <= task.updated_at;
    if (status !== 'active' || !isCurrent) continue;
    list.push({ ...notice('memory_tidy', 'warn', { type: 'task', id: task.id }, `${name}的記憶整理好了，等你看過再更新。`), task_id: task.id, resident_id: id, resident_name: name });
  }
  return list;
}

async function attentionList(store, { residents, worlds }) {
  const list = [];
  for (const alert of await store.list('alerts', { where: { status: 'open' }, order: '-rowid', limit: 50 })) {
    // The world's own notice below says the same and leads to the button that solves it.
    if (alert.rule === 'limit_reached' && worlds.get(alert.world_id)?.status === 'limit_reached') continue;
    list.push(notice('alert', alert.severity, { type: 'alert', id: alert.id }, alert.summary));
  }
  for (const world of worlds.values()) {
    const match = WORLD_NOTICES.find(([applies]) => applies(world));
    if (match) list.push(notice(match[1], match[2], { type: 'world', id: world.id }, match[3](world.name)));
  }
  list.push(...await tidyNotices(store, residents));
  const { memory_limit: limit } = await readOptions(store);
  const lessons = await store.list('lessons', { where: { status: 'pending' }, columns: ['resident_id'] });
  const memories = await currentMemories(store, [...residents.values()]);
  for (const resident of residents.values()) {
    const pending = lessons.filter((lesson) => lesson.resident_id === resident.id).length;
    if (pending) list.push(notice('pending_lesson', 'warn', { type: 'resident', id: resident.id }, `${resident.name}有 ${pending} 條心得等你審核。`));
    if (memories.get(resident.id).items.length >= limit) {
      list.push(notice('memory_full', 'info', { type: 'resident', id: resident.id }, `${resident.name}的記憶已滿 ${limit} 條，可以交辦一件「整理記憶」。`));
    }
  }
  return list.sort((left, right) => LEVEL_ORDER[left.severity] - LEVEL_ORDER[right.severity]);
}

const countByStatus = async (store, table, statuses) =>
  Object.fromEntries(await Promise.all(statuses.map(async (status) => [status, await store.count(table, { status })])));

export async function overview(ctx) {
  const { store } = ctx;
  const names = await directory(store);
  const recent = await store.list('events', { order: '-rowid', limit: 20 });
  const tasks = await countByStatus(store, 'tasks', ['open', 'claimed', 'done', 'skipped', 'cancelled']);
  const lessons = await countByStatus(store, 'lessons', ['pending', 'approved', 'rejected']);
  const amount = (rows, wanted) => [...rows.values()].filter(({ status }) => status === wanted).length;
  return {
    aeon: await describeAeon(ctx),
    counts: {
      residents: amount(names.residents, 'active'),
      worlds: names.worlds.size,
      running_worlds: amount(names.worlds, 'running'),
      open_tasks: tasks.open,
      claimed_tasks: tasks.claimed,
      pending_lessons: lessons.pending,
      open_alerts: await store.count('alerts', { status: 'open' }),
      tasks,
      lessons,
      active_keys: [...names.keys.values()].filter((key) => keyStatus(key, ctx.now()) === 'active').length,
    },
    has_demo: Boolean(await store.get('settings', { key: 'demo' })),
    worlds: await describeWorlds(store, names),
    attention: await attentionList(store, names),
    recent_events: recent.map((event) => describeEvent(event, names)),
  };
}
