// Memory versions. A version is never changed; every change adds the next one, so the admin can
// compare and restore. The resident row points at the version in use.
import { hashOf } from './canonical.mjs';
import { newId } from './random.mjs';

export const MEMORY_KINDS = ['lesson', 'skill', 'fact'];

export async function addVersion(tx, resident, { reason, items, note = null }) {
  const [last] = await tx.store.list('memory_versions', { where: { resident_id: resident.id }, order: '-seq', limit: 1 });
  const version = { id: newId(tx.ctx, 'mv'), resident_id: resident.id, seq: (last?.seq ?? 0) + 1, parent_id: resident.head_version ?? null, reason, items, note, created_at: tx.at };
  const { resident_id: residentId, seq, parent_id: parentId } = version;
  version.hash = await hashOf({ resident_id: residentId, seq, parent_id: parentId, reason, items });
  tx.insert('memory_versions', version);
  return version;
}

// Moves the resident to a new version; fails and retries if someone else moved it first.
export async function changeMemory(tx, resident, change) {
  const version = await addVersion(tx, resident, change);
  tx.update('residents', { id: resident.id, head_version: resident.head_version }, { head_version: version.id, updated_at: tx.at });
  return version;
}

// The memory each of these residents has now, as a map from resident id. One query for all of them.
export async function currentMemories(store, residents) {
  const versions = await store.list('memory_versions', { where: { id: { in: residents.map((resident) => resident.head_version) } } });
  return new Map(versions.map((version) => [version.resident_id, version]));
}

// The memory a resident brings to a task: the pinned version in a frozen world, else the latest.
export async function memoryFor(store, residentId, pinned = null) {
  const id = pinned ?? (await store.get('residents', { id: residentId })).head_version;
  return store.get('memory_versions', { id });
}
