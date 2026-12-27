// Residents: identity, persona, core, and the admin's operations on their memory.
import { sameValue } from './canonical.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { allowLearning, isCopy, keepOriginal, profileOf, profileVersion, releaseLife, rememberOrigin, requireOriginal } from './identity.mjs';
import { onlyFields, readFlag, readInteger, readList, readObject, readOneOf, readOption, readText } from './input.mjs';
import { MEMORY_KINDS, addVersion, changeMemory, memoryFor, readVersion } from './memory.mjs';
import { newId } from './random.mjs';
import { ADMIN, readOptions } from './settings.mjs';
import { AEON_LOG, laterThan, transact } from './tx.mjs';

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

export async function insertPerson(tx, input, index, { demo = false, items = [], batch, space } = {}) {
  const ctx = tx.ctx;
  const id = newId(ctx, space ? 'res_' + space.kind : 'res');
  const resident = {
    id,
    name: readText(input, 'name', { max: 40 }),
    persona: readText(input, 'persona', { max: 2000, fallback: '' }),
    core: readCore(input, {}),
    color: readColor(input, COLORS[index % COLORS.length]),
    auto_approve: readFlag(input, 'auto_approve'),
    status: 'active', demo, created_at: tx.at, updated_at: tx.at,
  };
  const version = await addVersion(tx, resident, { reason: 'initial', items });
  resident.head_version = version.id;
  tx.insert('residents', resident);
  const origin_hash = await rememberOrigin(tx, resident, true);
  tx.event(AEON_LOG, { kind: 'resident_created', actor: ADMIN, data: { resident_id: id, name: resident.name, memory_version: version.id, demo, origin_hash, batch, ...space } });
  return resident;
}

export async function createResident(ctx, input, { demo = false } = {}) {
  onlyFields(input, FIELDS);
  return transact(ctx, async (tx) => ({ resident: await insertPerson(tx, input, await tx.store.count('residents'), { demo }) }));
}

// Preferences on an imported list are ordinary memories. Nothing else puts a fact of this importance into a resident's
// very first version, and a memory keeps its id when it is reworded, so they can be told apart later.
const PREFERENCE = { kind: 'fact', importance: 7 };

// For each resident, the ids of the memories that came in as preferences.
export async function importedPreferences(store, ids) {
  const first = await store.list('memory_versions', { where: { resident_id: { in: ids }, seq: 1 }, columns: ['resident_id', 'items'] });
  return preferencesFrom(first);
}

export function preferencesFrom(first) {
  const isPreference = ({ kind, importance, source }) => source?.via === 'sample' ? source.preference : kind === PREFERENCE.kind && importance === PREFERENCE.importance;
  return new Map(first.map(({ resident_id: id, items }) => [id, new Set(items.filter(isPreference).map((item) => item.id))]));
}

function initialData(ctx, raw, limit, at) {
  const { preferences, training, ...profile } = readObject({ raw }, 'raw');
  onlyFields(profile, ['name', 'persona', 'core']);
  const entries = (field, values, how) => readList({ [field]: values }, field, { max: limit, fallback: [] }).map((text) => ({ text, ...how }));
  const items = [...entries('preferences', preferences, PREFERENCE), ...entries('training', training, { kind: 'lesson', importance: 5 })];
  if (items.length > limit) throw new AeonError('invalid_input', { field: 'training', zh: `每人最多 ${limit} 條起始記憶。`, en: 'too many initial memories' });
  return { profile, items: readMemoryItems(ctx, { items }, { at }) };
}

export async function appendResidents(tx, input) {
  onlyFields(input, ['profiles', 'batch', 'version']);
  const batch = readText(input, 'batch', { max: 60, fallback: '匯入 ' + tx.at });
  const { memory_limit } = await readOptions(tx.store);
  const offset = await tx.store.count('residents');
  const members = [];
  for (const [index, raw] of readList(input, 'profiles', { min: 1, max: 200 }).entries()) {
    const { id, name } = await readOneOf(index, raw, () => {
      const { profile, items } = initialData(tx.ctx, raw, memory_limit, tx.at);
      return insertPerson(tx, profile, offset + index, { items, batch });
    });
    members.push({ id, name, batch });
  }
  return { members, added: members.length };
}

export async function updateResident(ctx, id, input) {
  requireOriginal(id);
  onlyFields(input, FIELDS);
  return transact(ctx, async (tx) => {
    const before = activeResident(await tx.store.get('residents', { id }));
    const origin_hash = await keepOriginal(tx, before);
    const patch = {
      name: readText(input, 'name', { max: 40, fallback: before.name }),
      persona: readText(input, 'persona', { max: 2000, fallback: input.persona === '' ? '' : before.persona }),
      core: readCore(input, before.core),
      color: readColor(input, before.color),
      auto_approve: readFlag(input, 'auto_approve', before.auto_approve),
      updated_at: laterThan(before.updated_at, tx.at),
    };
    tx.update('residents', { id, status: 'active', updated_at: before.updated_at }, patch);
    releaseLife(tx, { resident_id: id });
    const changed = Object.fromEntries(Object.keys(input).map((field) => [field, patch[field]]));
    tx.event(AEON_LOG, { kind: 'resident_changed', actor: ADMIN, data: { resident_id: id, changed, origin_hash, before: profileOf(before), before_version: await profileVersion(before) } });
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

function retire(tx, { id, updated_at: before }) {
  tx.update('residents', { id, status: 'active' }, { status: 'retired', updated_at: laterThan(before, tx.at) });
  releaseLife(tx, { resident_id: id });
  tx.updateAny('lives', { resident_id: id }, { enabled: false });
  tx.updateAny('tasks', { resident_id: id, review: 'reflect' }, { review: null });
  tx.updateAny('tasks', { resident_id: id, status: { in: ['open', 'claimed'] } }, { status: 'cancelled', claimed_by: null, lease_until: null, updated_at: tx.at });
  tx.event(AEON_LOG, { kind: 'resident_retired', actor: ADMIN, data: { resident_id: id } });
}

export async function retireBatch(tx, input) {
  onlyFields(input, ['ids', 'version']);
  const ids = readList(input, 'ids', { min: 1, max: 200 });
  if (ids.some((id) => typeof id !== 'string' || isCopy(id))) throw new AeonError('copy_only');
  const where = { resident_id: { in: ids } };
  const people = await tx.store.list('residents', { where: { id: { in: ids }, status: 'active' } });
  if (people.length !== ids.length) throw new AeonError('resident_retired');
  await requireNoUnfinishedWorld(tx, where.resident_id);
  for (const person of people) retire(tx, person);
  return { removed: ids.length, profiles: people.map(({ name, persona, core }) => ({ name, persona, core })) };
}

export async function retireResident(ctx, id) {
  requireOriginal(id);
  await transact(ctx, async (tx) => {
    const person = activeResident(await tx.store.get('residents', { id }));
    await requireNoUnfinishedWorld(tx, id);
    retire(tx, person);
  });
  return { resident: await ctx.store.get('residents', { id }) };
}

// Existing items keep their id, source and date; new ones are marked as written by the admin.
export function readMemoryItems(ctx, input, { before = [], at }) {
  return readList(input, 'items', { max: Math.max(MAX_ITEMS, before.length) }).map((raw) => {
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

const readNote = (input) => readText(input, 'note', { max: 500, fallback: '' });

// The item as it is now. `base` names the version the person was looking at: if the item was different there, somebody
// else has changed it since, and the person should see that first.
async function itemToChange(tx, resident, items, input) {
  const id = readText(input, 'id', { max: 40 });
  const base = readText(input, 'base', { max: 40, fallback: null });
  const item = items.find((entry) => entry.id === id);
  if (!item) throw new AeonError('memory_gone');
  if (!base) return item;
  const seen = mustFind(await readVersion(tx.store, resident.id, { id: base }), 'memory_version');
  if (!sameValue(seen.items.find((entry) => entry.id === id) ?? null, item)) throw new AeonError('memory_changed');
  return item;
}

const namedVersion = async (tx, resident, input) => mustFind(await readVersion(tx.store, resident.id, { id: readText(input, 'version_id', { max: 40 }) }), 'memory_version');

// Each answers with the next version, or with nothing when the memory is already the way it should be.
const MEMORY_CHANGES = {
  async restore(tx, resident, items, input) {
    onlyFields(input, ['version_id']);
    const version = await namedVersion(tx, resident, input);
    return { reason: 'restore', items: version.items, note: `還原到第 ${version.seq} 版` };
  },
  async reset(tx, resident, items, input) {
    onlyFields(input, ['note']);
    return { reason: 'reset', items: [], note: readNote(input) };
  },
  async add(tx, resident, items, input) {
    onlyFields(input, ['text', 'kind', 'importance']);
    return { reason: 'edit', items: [...items, ...readMemoryItems(tx.ctx, { items: [input] }, { at: tx.at })] };
  },
  async change(tx, resident, items, input) {
    onlyFields(input, ['id', 'text', 'kind', 'importance', 'base']);
    const item = await itemToChange(tx, resident, items, input);
    const [changed] = readMemoryItems(tx.ctx, { items: [{ text: item.text, ...input }] }, { before: [item], at: tx.at });
    return { reason: 'edit', items: items.map((entry) => (entry === item ? changed : entry)) };
  },
  async remove(tx, resident, items, input) {
    onlyFields(input, ['id', 'base']);
    const item = await itemToChange(tx, resident, items, input);
    return { reason: 'edit', items: items.filter((entry) => entry !== item) };
  },
  // The one that was taken out, as it was in that version, with where it came from. What was written since stays.
  async back(tx, resident, items, input) {
    onlyFields(input, ['id', 'version_id']);
    const id = readText(input, 'id', { max: 40 });
    const { items: earlier } = await namedVersion(tx, resident, input);
    const item = earlier.find((entry) => entry.id === id);
    if (!item) throw new AeonError('memory_gone');
    return items.some((entry) => entry.id === id) ? null : { reason: 'edit', items: [...items, item], note: '放回拿掉的記憶' };
  },
  // A whole new list takes the place of everything, so it has to say which version it was written from.
  async edit(tx, resident, items, input) {
    onlyFields(input, ['items', 'base', 'note']);
    if (readText(input, 'base', { max: 40 }) !== resident.head_version) throw new AeonError('memory_changed');
    return { reason: 'edit', items: readMemoryItems(tx.ctx, input, { before: items, at: tx.at }), note: readNote(input) };
  },
};
const LOGGED_AS = { restore: 'memory_restore', reset: 'memory_reset' };
export const MEMORY_COMMANDS = Object.keys(MEMORY_CHANGES);

export async function changeResidentMemory(ctx, id, change, input) {
  return transact(ctx, async (tx) => {
    await allowLearning(tx.store, id);
    const resident = activeResident(await tx.store.get('residents', { id }));
    const memory = await memoryFor(tx.store, id, resident.head_version);
    const next = await MEMORY_CHANGES[change](tx, resident, memory.items, input);
    if (!next) return { memory };
    const version = await changeMemory(tx, resident, next);
    tx.event(AEON_LOG, { kind: LOGGED_AS[change] ?? 'memory_edit', actor: ADMIN, data: { resident_id: id, memory_version: version.id, seq: version.seq, hash: version.hash } });
    return { memory: version };
  });
}
