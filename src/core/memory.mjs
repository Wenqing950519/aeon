// Memory versions. A version is never changed; every change adds the next one, so the admin can
// compare and restore. The resident row points at the version in use.
import { hashOf } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { releaseLife } from './identity.mjs';
import { newId } from './random.mjs';
import { readOptions } from './settings.mjs';
import { laterThan } from './tx.mjs';

export const MEMORY_KINDS = ['lesson', 'skill', 'fact'];

export const memoryHash = ({ resident_id, seq, parent_id, reason, items }) => hashOf({ resident_id, seq, parent_id, reason, items });

// Every item of a memory has an id of its own, whatever brought it there: a version is written this way and read this
// way. Where an older one has the same id twice, the second is always read under the same other id, so whoever changes
// or takes out one of them gets that one.
export function withOwnIds(items) {
  const given = new Set(items.map(({ id }) => id));
  if (given.size === items.length) return items;
  const seen = new Set();
  return items.map((item) => {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      return item;
    }
    let count = 2;
    while (given.has(`${item.id}_${count}`)) count += 1;
    const id = `${item.id}_${count}`;
    given.add(id);
    return { ...item, id };
  });
}

const read = (version) => version && { ...version, items: withOwnIds(version.items) };

// One version of the memory of this resident, or nothing. which: its id or its number.
export const readVersion = async (store, residentId, which) => read(await store.get('memory_versions', { ...which, resident_id: residentId }));

export async function addVersion(tx, resident, { reason, items: wanted, note = null }) {
  const items = withOwnIds(wanted);
  const [last] = reason === 'initial' ? [] : await tx.store.list('memory_versions', { where: { resident_id: resident.id }, order: '-seq', limit: 1 });
  const version = { id: newId(tx.ctx, 'mv'), resident_id: resident.id, seq: (last?.seq ?? 0) + 1, parent_id: resident.head_version ?? null, reason, items, note, created_at: tx.at };
  version.hash = await memoryHash(version);
  tx.insert('memory_versions', version);
  return version;
}

// The one limit for every way of adding. A memory already past it may stay as long as it is, or get shorter.
async function requireRoom(store, resident, items) {
  const { memory_limit: limit } = await readOptions(store);
  if (items.length <= limit) return;
  const before = await memoryFor(store, resident.id, resident.head_version);
  if (items.length > before.items.length) throw new AeonError('memory_full', { limit });
}

// Moves the resident to a new version; fails and retries if someone else moved it first.
export async function changeMemory(tx, resident, change, { inLife = false } = {}) {
  if (change.reason !== 'restore') await requireRoom(tx.store, resident, change.items);
  const version = await addVersion(tx, resident, change);
  tx.update('residents', { id: resident.id, head_version: resident.head_version }, { head_version: version.id, updated_at: laterThan(resident.updated_at, tx.at) });
  if (!inLife) releaseLife(tx, { resident_id: resident.id });
  return version;
}

// The memory each of these residents has now, as a map from resident id. One query for all of them.
export async function currentMemories(store, residents) {
  const versions = await store.list('memory_versions', { where: { id: { in: residents.map((resident) => resident.head_version) } } });
  return new Map(versions.map((version) => [version.resident_id, read(version)]));
}

// The memory a resident brings to a task: the pinned version in a frozen world, else the latest.
export async function memoryFor(store, residentId, pinned = null) {
  const id = pinned ?? (await store.get('residents', { id: residentId })).head_version;
  return read(await store.get('memory_versions', { id }));
}
