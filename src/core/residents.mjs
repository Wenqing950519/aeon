// Residents: identity, persona, core, and the admin's operations on their memory.
import { AeonError, mustFind } from './errors.mjs';
import { onlyFields, readFlag, readInteger, readList, readObject, readOption, readText } from './input.mjs';
import { MEMORY_KINDS, addVersion, changeMemory, currentMemories, memoryFor } from './memory.mjs';
import { newId } from './random.mjs';
import { ADMIN, readOptions } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';

const COLORS = ['#3b82f6', '#f97316', '#10b981', '#a855f7', '#ef4444', '#14b8a6', '#eab308', '#ec4899', '#6366f1', '#84cc16', '#06b6d4', '#f43f5e'];
const FIELDS = ['name', 'persona', 'core', 'color', 'auto_approve'];
const MAX_ITEMS = 200;

function readCore(input, before) {
  const core = readObject(input, 'core', before);
  onlyFields(core, ['role', 'values', 'boundaries']);
  return Object.fromEntries(['role', 'values', 'boundaries'].map((field) => [field, readText(core, field, { max: 500, fallback: '' })]));
}

function readColor(input, fallback) {
  const color = readText(input, 'color', { max: 7, fallback });
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new AeonError('invalid_input', { field: 'color', zh: '必須是像 #3b82f6 這樣的色碼。', en: 'must look like #3b82f6' });
  return color;
}

export const activeResident = (resident) => {
  if (mustFind(resident, 'resident').status === 'retired') throw new AeonError('resident_retired');
  return resident;
};

// For commands that hand this resident new work: retiring or removing them meanwhile makes the command run again.
export async function requireActiveResident(tx, id) {
  const resident = activeResident(await tx.store.get('residents', { id }));
  tx.require('residents', { id, status: 'active' });
  return resident;
}

export async function createResident(ctx, input, { demo = false } = {}) {
  onlyFields(input, FIELDS);
  return transact(ctx, async (tx) => {
    const id = newId(ctx, 'res');
    const resident = {
      id,
      name: readText(input, 'name', { max: 40 }),
      persona: readText(input, 'persona', { max: 2000 }),
      core: readCore(input, {}),
      color: readColor(input, COLORS[(await tx.store.count('residents')) % COLORS.length]),
      auto_approve: readFlag(input, 'auto_approve'),
      status: 'active', demo, created_at: tx.at, updated_at: tx.at,
    };
    const version = await addVersion(tx, resident, { reason: 'initial', items: [] });
    resident.head_version = version.id;
    tx.insert('residents', resident);
    tx.event(AEON_LOG, { kind: 'resident_created', actor: ADMIN, data: { resident_id: id, name: resident.name, memory_version: version.id, demo } });
    return { resident };
  });
}

export async function updateResident(ctx, id, input) {
  onlyFields(input, FIELDS);
  return transact(ctx, async (tx) => {
    const before = activeResident(await tx.store.get('residents', { id }));
    const patch = {
      name: readText(input, 'name', { max: 40, fallback: before.name }),
      persona: readText(input, 'persona', { max: 2000, fallback: before.persona }),
      core: readCore(input, before.core),
      color: readColor(input, before.color),
      auto_approve: readFlag(input, 'auto_approve', before.auto_approve),
      updated_at: tx.at,
    };
    tx.update('residents', { id, updated_at: before.updated_at }, patch);
    tx.event(AEON_LOG, { kind: 'resident_changed', actor: ADMIN, data: { resident_id: id, changed: input } });
    return { resident: { ...before, ...patch } };
  });
}

// Worlds only ever move towards finished, so the answer holds as long as no seat is added.
async function requireNoUnfinishedWorld(tx, residentId) {
  const seats = await tx.store.list('seats', { where: { resident_id: residentId } });
  tx.require('seats', { resident_id: residentId }, seats.length);
  if (!seats.length) return;
  if (await tx.store.count('worlds', { id: { in: seats.map((seat) => seat.world_id) }, status: { ne: 'finished' } })) throw new AeonError('resident_busy');
}

export async function retireResident(ctx, id) {
  await transact(ctx, async (tx) => {
    activeResident(await tx.store.get('residents', { id }));
    await requireNoUnfinishedWorld(tx, id);
    tx.update('residents', { id, status: 'active' }, { status: 'retired', updated_at: tx.at });
    tx.updateAny('tasks', { resident_id: id, status: { in: ['open', 'claimed'] } }, { status: 'cancelled', claimed_by: null, lease_until: null, updated_at: tx.at });
    tx.event(AEON_LOG, { kind: 'resident_retired', actor: ADMIN, data: { resident_id: id } });
  });
  return { resident: await ctx.store.get('residents', { id }) };
}

// Existing items keep their id, source and date; new ones are marked as written by the admin.
export function readMemoryItems(ctx, input, { before = [], at }) {
  return readList(input, 'items', { max: MAX_ITEMS }).map((raw) => {
    const item = readObject({ item: raw }, 'item');
    const known = before.find((entry) => entry.id === item.id);
    return {
      id: known?.id ?? newId(ctx, 'mem'),
      text: readText(item, 'text', { max: 500 }),
      kind: readOption(item, 'kind', MEMORY_KINDS, known?.kind ?? 'lesson'),
      importance: readInteger(item, 'importance', { min: 1, max: 10, fallback: known?.importance ?? 5 }),
      source: known?.source ?? { via: 'admin' },
      added: known?.added ?? at,
    };
  });
}

const MEMORY_CHANGES = {
  async restore(tx, resident, input) {
    const id = readText(input, 'version_id', { max: 40 });
    const { items, seq } = mustFind(await tx.store.get('memory_versions', { id, resident_id: resident.id }), 'memory_version');
    return { reason: 'restore', items, note: `還原到第 ${seq} 版` };
  },
  reset: async (tx, resident, input) => ({ reason: 'reset', items: [], note: readText(input, 'note', { max: 500, fallback: '' }) }),
  async edit(tx, resident, input) {
    const { items: before } = await memoryFor(tx.store, resident.id);
    return { reason: 'edit', items: readMemoryItems(tx.ctx, input, { before, at: tx.at }), note: readText(input, 'note', { max: 500, fallback: '' }) };
  },
};

export async function changeResidentMemory(ctx, id, change, input) {
  return transact(ctx, async (tx) => {
    const resident = activeResident(await tx.store.get('residents', { id }));
    const version = await changeMemory(tx, resident, await MEMORY_CHANGES[change](tx, resident, input));
    tx.event(AEON_LOG, { kind: `memory_${change}`, actor: ADMIN, data: { resident_id: id, memory_version: version.id, seq: version.seq, hash: version.hash } });
    return { memory: version };
  });
}

// Counted from the activity log, never typed in.
async function trackRecord(store, residentId, seats) {
  const record = { worlds: seats.length, decisions: 0, passes: 0, assignments: 0, by_via: {}, actions: {}, last_active_at: null };
  const count = (table, key) => { table[key] = (table[key] ?? 0) + 1; };
  const seen = (event) => { if (!record.last_active_at || event.at > record.last_active_at) record.last_active_at = event.at; };
  for (const { world_id: worldId } of seats) {
    const events = await store.list('events', { where: { world_id: worldId, kind: { in: ['decision', 'step'] } } });
    for (const event of events.filter(({ data }) => data.resident_id === residentId)) {
      record.decisions += 1;
      if (event.data.action.kind === 'pass') record.passes += 1;
      count(record.by_via, event.data.via);
      count(record.actions, event.data.action.kind);
      if (!event.data.forced) seen(event);
    }
  }
  const reports = await store.list('events', { where: { world_id: AEON_LOG, kind: 'assignment_reported' } });
  for (const event of reports.filter(({ data }) => data.resident_id === residentId)) {
    record.assignments += 1;
    count(record.by_via, event.data.via);
    seen(event);
  }
  return record;
}

export async function listResidents(ctx) {
  const { store } = ctx;
  const { memory_limit: limit } = await readOptions(store);
  const worldNames = new Map((await store.list('worlds', { columns: ['id', 'name'] })).map(({ id, name }) => [id, name]));
  const rows = await store.list('residents');
  const memories = await currentMemories(store, rows);
  const pending = await store.list('lessons', { where: { status: 'pending' }, columns: ['resident_id'] });
  const seats = Map.groupBy(await store.list('seats'), (seat) => seat.resident_id);
  const residents = await Promise.all(rows.map(async (resident) => ({
    ...resident,
    memory_count: memories.get(resident.id).items.length,
    memory_seq: memories.get(resident.id).seq,
    memory_limit: limit,
    pending_lessons: pending.filter((lesson) => lesson.resident_id === resident.id).length,
    tasks_done: await store.count('tasks', { resident_id: resident.id, status: 'done' }),
    worlds: (seats.get(resident.id) ?? []).map(({ world_id: id }) => ({ id, name: worldNames.get(id) })),
  })));
  return { residents };
}

export async function residentDetail(ctx, id) {
  const { store } = ctx;
  const resident = mustFind(await store.get('residents', { id }), 'resident');
  const seats = await store.list('seats', { where: { resident_id: id } });
  const worlds = [];
  for (const { world_id: worldId } of seats) {
    const { name, status, round } = await store.get('worlds', { id: worldId });
    worlds.push({ id: worldId, name, status, round });
  }
  return {
    resident,
    memory: await memoryFor(store, id),
    memory_limit: (await readOptions(store)).memory_limit,
    versions: await store.list('memory_versions', { where: { resident_id: id }, order: '-seq' }),
    lessons: await store.list('lessons', { where: { resident_id: id }, order: '-rowid' }),
    worlds,
    track_record: { ...(await trackRecord(store, id, seats)), lessons_approved: await store.count('lessons', { resident_id: id, status: 'approved' }) },
  };
}
