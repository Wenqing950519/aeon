// Admin commands on worlds. Every one of them is written to that world's activity log.
import { OPEN_CRITICAL, openCriticals, pauseWorldNow } from './alerts.mjs';
import { hashOf } from './canonical.mjs';
import { advance, applyAction, applyRuling, endWorld, openRound, requireRunning, rngFor, roundCollected, settleRound, skipTurn } from './engine.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { isObject, onlyFields, readFlag, readInteger, readList, readObject, readOption, readText } from './input.mjs';
import { memoryFor } from './memory.mjs';
import { newId, newSeed } from './random.mjs';
import { requireActiveResident } from './residents.mjs';
import { decisionsOf, namesOf } from './seats.mjs';
import { ADMIN, readOptions, requireAeonActive } from './settings.mjs';
import { transact } from './tx.mjs';
import { checkSeatCount, readConfig, templateById } from '../templates/index.mjs';
import { seatName } from '../templates/shape.mjs';

const FIELDS = ['name', 'template', 'purpose', 'guidelines', 'config', 'residents', 'max_rounds', 'mode', 'freeze_memory', 'seed'];
const MAX_ROUNDS = 1000;
const MAX_SEED = 2 ** 31;
const DEFAULT_ROUNDS = 10;

const AS_ADMIN = { actor: ADMIN, via: 'admin' };

async function readSeats(tx, input, template) {
  const ids = readList(input, 'residents', { max: 100 });
  checkSeatCount(template, ids.length);
  if (new Set(ids).size !== ids.length) throw new AeonError('invalid_input', { field: 'residents', zh: '同一位居民不能重複加入。', en: 'must not repeat a resident' });
  const seats = [];
  for (const [index, id] of ids.entries()) {
    const { name } = await requireActiveResident(tx, String(id));
    seats.push({ seat: seatName(index), resident_id: id, name });
  }
  return seats;
}

export async function createWorld(ctx, input, { demo = false } = {}) {
  onlyFields(input, FIELDS);
  const template = templateById(input.template);
  const episode = template.meta.mode === 'episode';
  const id = await transact(ctx, async (tx) => {
    const seats = await readSeats(tx, input, template);
    const seed = readInteger(input, 'seed', { min: 1, max: MAX_SEED, fallback: newSeed(ctx) });
    const config = readConfig(template, readObject(input, 'config', {}), seats);
    const state = template.init({ config, seats, rng: rngFor(seed, 'init') });
    const world = {
      id: newId(ctx, 'wld'),
      name: readText(input, 'name', { max: 60 }),
      template: template.meta.id,
      purpose: readText(input, 'purpose', { max: 1000, fallback: template.meta.purpose }),
      guidelines: readText(input, 'guidelines', { max: 2000, fallback: (await readOptions(tx.store)).default_guidelines }),
      config,
      limits: { max_rounds: episode ? 1 : readInteger(input, 'max_rounds', { min: 1, max: MAX_ROUNDS, fallback: DEFAULT_ROUNDS }) },
      mode: readOption(input, 'mode', ['auto', 'manual'], 'auto'),
      freeze_memory: readFlag(input, 'freeze_memory'),
      status: 'draft', round: 0, round_status: 'idle', revision: 1, seed, state, demo, created_at: tx.at, updated_at: tx.at,
    };
    tx.insert('worlds', world);
    for (const { seat, resident_id: residentId } of seats) tx.insert('seats', { world_id: world.id, seat, resident_id: residentId });
    const { name, purpose, guidelines, limits, mode, freeze_memory: freezeMemory } = world;
    tx.event(world.id, {
      kind: 'world_created', actor: ADMIN,
      data: { settings: { name, template: world.template, template_version: template.meta.version, purpose, guidelines, config, mode, seed, freeze_memory: freezeMemory }, limits, seats, state_hash: await hashOf(state) },
    });
    return world.id;
  });
  return { world_id: id };
}

async function command(ctx, id, run) {
  await transact(ctx, async (tx) => run(tx, await tx.world(id)));
  return { world_id: id };
}

export const startWorld = (ctx, id) => command(ctx, id, async (tx, world) => {
  await requireAeonActive(tx);
  if (world.status !== 'draft') throw new AeonError('world_started');
  if (world.freeze_memory) {
    for (const { seat, resident_id: residentId } of await tx.store.list('seats', { where: { world_id: id } })) {
      tx.update('seats', { world_id: id, seat }, { memory_version: (await memoryFor(tx.store, residentId)).id });
    }
  }
  world.status = 'running';
  tx.event(id, { kind: 'world_started', actor: ADMIN });
  await openRound(tx, world, ADMIN);
});

export async function openNextRound(tx, world) {
  await requireAeonActive(tx);
  requireRunning(world);
  if (templateById(world.template).meta.mode === 'episode') throw new AeonError('no_rounds');
  if (world.round_status !== 'idle') throw new AeonError('round_open');
  await openRound(tx, world, ADMIN);
}

export const openRoundNow = (ctx, id) => command(ctx, id, openNextRound);

async function forceSettle(tx, world, missing) {
  const who = { ...AS_ADMIN, forced: true };
  if (templateById(world.template).meta.mode === 'episode') {
    for (const task of missing) await applyAction(tx, { world, task, action: { kind: 'finish', note: '管理員提前結束。' }, who });
    return;
  }
  for (const task of missing) await skipTurn(tx, { world, task, who });
  const passes = Object.fromEntries(missing.map((task) => [task.seat, { kind: 'pass' }]));
  await roundCollected(tx, world, { decisions: { ...(await decisionsOf(tx.store, world)), ...passes }, forced: missing.map((task) => task.seat), actor: ADMIN, settleNow: true });
}

export const settleWorld = (ctx, id, input) => command(ctx, id, async (tx, world) => {
  onlyFields(input, ['force']);
  const force = readFlag(input, 'force');
  await requireAeonActive(tx);
  requireRunning(world);
  if (world.round_status === 'hosting') throw new AeonError('host_pending');
  if (world.round_status === 'idle') throw new AeonError('round_not_open');
  const missing = await tx.store.list('tasks', { where: { world_id: id, kind: 'turn', round: world.round, status: { in: ['open', 'claimed'] } } });
  if (missing.length && !force) {
    const names = await namesOf(tx.store, id);
    throw new AeonError('round_incomplete', { names: missing.map((task) => names[task.seat]) });
  }
  if (missing.length) await forceSettle(tx, world, missing);
  else await settleRound(tx, world, { decisions: await decisionsOf(tx.store, world), actor: ADMIN });
});

export const pauseWorld = (ctx, id, input) => command(ctx, id, async (tx, world) => {
  requireRunning(world);
  pauseWorldNow(tx, world, ADMIN, readText(input, 'reason', { max: 200, fallback: '管理員暫停' }));
});

// Also the way past a round limit: resume with a higher max_rounds.
export const resumeWorld = (ctx, id, input) => command(ctx, id, async (tx, world) => {
  onlyFields(input, ['max_rounds']);
  await requireAeonActive(tx);
  const wasAtLimit = world.status === 'limit_reached';
  if (world.status !== 'paused' && !wasAtLimit) throw new AeonError('world_not_paused');
  if ((await openCriticals(tx.store, { world_id: id })).length) throw new AeonError('unacked_critical');
  tx.require('alerts', { ...OPEN_CRITICAL, world_id: id }, 0);
  const maxRounds = readInteger(input, 'max_rounds', { min: 1, max: MAX_ROUNDS, fallback: world.limits.max_rounds });
  if (maxRounds < world.round || (wasAtLimit && maxRounds === world.round)) throw new AeonError('limit_not_raised');
  world.limits = { ...world.limits, max_rounds: maxRounds };
  world.status = 'running';
  world.pause_reason = null;
  tx.saveWorld(world);
  tx.event(id, { round: world.round, kind: 'world_resumed', actor: ADMIN, data: { limits: world.limits } });
  if (wasAtLimit) await advance(tx, world);
});

export const finishWorld = (ctx, id) => command(ctx, id, async (tx, world) => {
  if (world.status === 'finished') throw new AeonError('world_finished');
  endWorld(tx, world, ADMIN, 'admin');
});

async function bySeat(tx, id, ruling) {
  if (!isObject(ruling.private)) return ruling;
  const seats = await tx.store.list('seats', { where: { world_id: id } });
  const seatOf = Object.fromEntries(seats.map((row) => [row.resident_id, row.seat]));
  return { ...ruling, private: Object.fromEntries(Object.entries(ruling.private).map(([key, text]) => [seatOf[key] ?? key, text])) };
}

// The admin acts as host. `private` may be keyed by resident id.
export async function hostWorld(ctx, id, ruling, who = AS_ADMIN) {
  await transact(ctx, async (tx) => {
    const world = await tx.world(id);
    await requireAeonActive(tx);
    requireRunning(world);
    if (world.round_status !== 'hosting') throw new AeonError('no_ruling_due');
    const task = mustFind(await tx.store.get('tasks', { world_id: id, kind: 'host', round: world.round }), 'task');
    return applyRuling(tx, { world, task, ruling: await bySeat(tx, id, ruling), who });
  });
  return { world_id: id };
}
