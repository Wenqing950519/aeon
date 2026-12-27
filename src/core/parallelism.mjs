// Admission control counts live leases, never residents. Check both the limit and
// occupancy again at commit, so competing keys cannot claim the same last slot.
import { isInteger, onlyFields, readInteger } from './input.mjs';
import { BY_HAND } from './life-scope.mjs';
import { ADMIN, saveSetting } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';
import { MAX_SEATS } from '../templates/shape.mjs';

const DISTRICT_LIMIT = 200;
const key = 'district_parallelism';
// The limit is for connected AIs. A person who carries answers by hand needs no slot, and takes none from them.
const running = (at) => ({ enabled: true, lease_until: { gt: at }, owner: { ne: BY_HAND.id } });
export const takesSlot = ({ enabled, lease_until: until, owner }, at) => enabled && until > at && owner !== BY_HAND.id;

// For a backup. An installation from before there was a limit has neither a setting nor such an entry in the log.
export const DISTRICT_KIND = 'district_parallelism_changed';
export const isDistrictLimit = (value, actor) => actor.kind === ADMIN.kind && isInteger(value, 1, DISTRICT_LIMIT);
export const savedDistrictLimit = async (store) => (await store.get('settings', { key }))?.value ?? null;
export const districtLimit = async (store) => await savedDistrictLimit(store) ?? DISTRICT_LIMIT;

export function setDistrictLimit(ctx, input) {
  onlyFields(input, ['parallelism']);
  const parallelism = readInteger(input, 'parallelism', { min: 1, max: DISTRICT_LIMIT });
  return transact(ctx, async (tx) => {
    await saveSetting(tx, key, parallelism);
    tx.event(AEON_LOG, { kind: DISTRICT_KIND, actor: ADMIN, data: { parallelism } });
    return { parallelism };
  });
}

export async function districtCapacity(store, at) {
  const [parallelism, active] = await Promise.all([districtLimit(store), store.count('lives', running(at))]);
  return { parallelism, slots: Math.max(0, parallelism - active) };
}

export async function canJoinDistrict(tx) {
  const saved = await tx.store.get('settings', { key });
  const where = running(tx.at);
  const held = await tx.store.count('lives', where);
  if (held >= (saved?.value ?? DISTRICT_LIMIT)) return false;
  if (saved) tx.require('settings', { key, value: saved.value });
  else tx.require('settings', { key }, 0);
  tx.require('lives', where, held);
  return true;
}

export function worldLimit(input) {
  return readInteger(input, 'parallelism', { min: 1, max: MAX_SEATS });
}

export function setWorldLimit(ctx, id, input) {
  onlyFields(input, ['parallelism']);
  const parallelism = worldLimit(input);
  return transact(ctx, async (tx) => {
    const world = await tx.world(id);
    world.limits = { ...world.limits, parallelism };
    tx.saveWorld(world);
    tx.event(id, { round: world.round, kind: 'world_parallelism_changed', actor: ADMIN, data: { parallelism } });
    return { world_id: id };
  });
}

// held: how many of its tasks an AI works on now. A world from before there was a limit has none.
export const isWorldFull = ({ limits: { parallelism } }, held) => parallelism !== undefined && held >= parallelism;

export async function canJoinWorld(tx, world) {
  if (world.status !== 'running') return false;
  if (world.limits.parallelism === undefined) return true;
  const where = { world_id: world.id, status: 'claimed' };
  const held = await tx.store.count('tasks', where);
  if (isWorldFull(world, held)) return false;
  tx.require('worlds', { id: world.id, limits: world.limits });
  tx.require('tasks', where, held);
  return true;
}
