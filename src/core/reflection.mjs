// A decision can outlive a runner session. Keep only a marker on the original task.
// The immutable packet and the settlement event hold the evidence, even many rounds later.
import { AeonError } from './errors.mjs';
import { allowLearning } from './identity.mjs';
import { keyCovers } from './keys.mjs';
import { readGiven } from './pieces.mjs';

export const awaitingReflection = (key) => ({ kind: 'turn', status: 'done', done_by: key.id, review: 'reflect' });

const atRound = ({ world_id, round }, kind) => ({ world_id, round, kind });

async function settlement(tx, task) {
  const where = atRound(task, 'round_settled');
  const event = await tx.store.get('events', where);
  if (!event?.data.results?.[task.seat]) return null;
  tx.require('events', { ...where, hash: event.hash });
  return { round: task.round, result: event.data.results[task.seat] };
}

async function personalOutcome(tx, task, outcome) {
  const ruling = await tx.store.get('events', atRound(task, 'ruling'));
  if (!ruling) return outcome;
  const { public: everyone, private: individual } = ruling.data.ruling;
  return { ...outcome, public: everyone, private: individual?.[task.seat] ?? null };
}

// whose: the resident who looks back. Without one, whoever this key played comes first.
export async function nextReflection(tx, key, whose) {
  const mine = { ...awaitingReflection(key), ...(whose !== undefined && { resident_id: whose }) };
  // Only the oldest outstanding round of each world can be first in line.
  const tasks = await tx.store.list('tasks', {
    where: mine, columns: ['id', 'world_id', 'resident_id', 'kind', 'round'], per: 'world_id', limit: 1,
  });
  for (const candidate of tasks) {
    if (!keyCovers(key, candidate)) continue;
    const world = await tx.world(candidate.world_id);
    if (world.status === 'paused') continue;
    const task = await tx.store.get('tasks', { ...awaitingReflection(key), id: candidate.id });
    if (!task || !keyCovers(key, task)) continue;
    const outcome = await settlement(tx, task);
    if (!outcome) continue;
    const packet = await readGiven(tx.store, task);
    if (!packet?.you || packet.you.learning === false) continue;
    tx.require('worlds', { id: world.id, status: world.status });
    tx.require('tasks', { ...awaitingReflection(key), id: task.id });
    return { packet, action: task.result.action, settlement: await personalOutcome(tx, task, outcome) };
  }
  return null;
}

export async function checkReflection(tx, task, skip) {
  if (task.kind === 'turn' && task.result.action && !await settlement(tx, task)) {
    await allowLearning(tx.store, task.resident_id);
    throw new AeonError('round_unsettled');
  }
  if (skip && task.review === 'skipped_reflection') return;
  if (skip && task.review !== 'reflect') throw new AeonError('reflection_closed');
  if (task.review === 'reflect') {
    tx.update('tasks', { id: task.id, review: 'reflect', done_by: task.done_by }, { review: skip ? 'skipped_reflection' : null });
  }
}
