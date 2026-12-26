// The world engine: opening rounds, applying decisions, settling, and stopping at the limit.
// Every function works on the world object cached in `tx`; the revision check at commit time
// serialises all writers of one world.
import { raiseAlert } from './alerts.mjs';
import { hashOf } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { memoryFor } from './memory.mjs';
import { buildPacket } from './packet.mjs';
import { newId, seededRng } from './random.mjs';
import { scan, textsIn } from './rules.mjs';
import { decisionsOf, forPeople, namesOf } from './seats.mjs';
import { SYSTEM, readOptions, readRuleSwitches } from './settings.mjs';
import { isoTime } from './tx.mjs';
import { templateById } from '../templates/index.mjs';

// Fields that hold codes. They are scanned too, but a person reads only the words.
const CODE_FIELDS = ['kind', 'to', 'topic', 'key', 'value', 'category', 'offer_id', 'quote_id'];

const TEXT_ALERTS = {
  outside_contact: '寫出了網址、電子郵件或電話。',
  injection_like: '寫了像是在對其他居民或記憶下指令的句子。',
  identity_claim: '自稱是真人或現實中的人物。',
};

export const rngFor = (seed, label) => seededRng(`${seed}:${label}`);

export const newTask = (tx, fields) => ({
  id: newId(tx.ctx, 'tsk'), round: 0, brief: '', status: 'open', attempts: 0, expiries: 0, result: null, created_at: tx.at, updated_at: tx.at, ...fields,
});

// Matches a task only while the same key still holds it, or still nobody does. The status alone is not
// enough: after a missed deadline another key can hold the same task.
export const asRead = ({ id, status, claimed_by: holder }) => ({ id, status, claimed_by: holder });

async function openTasks(tx, world, seats) {
  const names = await namesOf(tx.store, world.id);
  for (const { seat, resident_id: residentId } of await tx.store.list('seats', { where: { world_id: world.id }, order: 'seat' })) {
    if (!seats.includes(seat)) continue;
    tx.insert('tasks', newTask(tx, { kind: 'turn', world_id: world.id, seat, resident_id: residentId, round: world.round, title: `第 ${world.round} 回合：${names[seat]}的決定` }));
  }
}

export async function openRound(tx, world, actor) {
  const template = templateById(world.template);
  let woken = null;
  if (!template.awake(world.state).length) ({ state: world.state, how: woken } = template.wake(world.state));
  const awake = template.awake(world.state);
  world.round += 1;
  world.round_status = 'collecting';
  tx.saveWorld(world);
  tx.event(world.id, { round: world.round, kind: 'round_opened', actor, data: { awake, woken, state_hash: await hashOf(world.state) } });
  await openTasks(tx, world, awake);
}

export function endWorld(tx, world, actor, reason) {
  world.status = 'finished';
  world.round_status = 'idle';
  tx.saveWorld(world);
  tx.updateAny('tasks', { world_id: world.id, status: { in: ['open', 'claimed'] } }, { status: 'cancelled', claimed_by: null, lease_until: null, updated_at: tx.at });
  tx.event(world.id, { round: world.round, kind: 'world_finished', actor, data: { reason } });
}

async function reachLimit(tx, world) {
  world.status = 'limit_reached';
  tx.saveWorld(world);
  tx.event(world.id, { round: world.round, kind: 'limit_reached', actor: SYSTEM, data: { max_rounds: world.limits.max_rounds } });
  await raiseAlert(tx, { rule: 'limit_reached', world_id: world.id, summary: `「${world.name}」已跑完 ${world.limits.max_rounds} 回合，先停在這裡。` });
}

// With nobody awake an automatic world only moves on by itself when a reminder is scheduled.
function canContinue(world) {
  const template = templateById(world.template);
  return template.awake(world.state).length > 0 || template.wake?.(world.state).how === 'sleep';
}

export async function advance(tx, world) {
  if (world.round >= world.limits.max_rounds) return reachLimit(tx, world);
  if (world.mode === 'auto' && canContinue(world)) return openRound(tx, world, SYSTEM);
  return undefined;
}

export async function settleRound(tx, world, { decisions, ruling = null, forced = [], actor }) {
  const template = templateById(world.template);
  const outcome = template.settle(world.state, decisions, rngFor(world.seed, `round:${world.round}`), ruling);
  world.state = outcome.state;
  world.round_status = 'idle';
  tx.saveWorld(world);
  for (const event of outcome.events) tx.event(world.id, { round: world.round, actor: SYSTEM, ...event });
  tx.event(world.id, { round: world.round, kind: 'round_settled', actor, data: { results: outcome.results, forced, state_hash: await hashOf(world.state) } });
  await advance(tx, world);
}

// Every awake seat has answered: ask the host, settle, or wait for the admin.
export async function roundCollected(tx, world, { decisions, forced = [], actor, settleNow = false }) {
  if (templateById(world.template).meta.hosted) {
    world.round_status = 'hosting';
    tx.saveWorld(world);
    tx.insert('tasks', newTask(tx, { kind: 'host', world_id: world.id, round: world.round, title: `第 ${world.round} 回合：主持人決定結果` }));
    tx.event(world.id, { round: world.round, kind: 'host_needed', actor: SYSTEM, data: { forced } });
    return;
  }
  if (world.mode === 'auto' || settleNow) {
    await settleRound(tx, world, { decisions, forced, actor });
    return;
  }
  world.round_status = 'ready';
  tx.saveWorld(world);
}

export async function scanText(tx, { value, world_id: worldId, task_id: taskId, key_id: keyId, who, rules }) {
  const names = worldId ? await namesOf(tx.store, worldId) : {};
  const shown = forPeople(textsIn(value, CODE_FIELDS).join('\n').slice(0, 5000), names).slice(0, 1000);
  const { found, isCut } = scan(textsIn(value), { rules });
  // This one has no switch: a text nobody checked to its end is always reported.
  if (isCut) await raiseAlert(tx, { rule: 'text_cut', severity: 'warn', world_id: worldId, task_id: taskId, key_id: keyId, summary: `${who}：內容太長，後面的部分沒有檢查。`, detail: { text: shown } });
  for (const rule of found) {
    await raiseAlert(tx, { rule, world_id: worldId, task_id: taskId, key_id: keyId, summary: `${who}${TEXT_ALERTS[rule]}`, detail: { text: shown } });
  }
}

async function scanRepetition(tx, world, { task, action, who, name }) {
  const { text } = templateById(world.template);
  const said = text?.(action);
  if (!said) return;
  const { threshold } = (await readRuleSwitches(tx.store)).repetition;
  const before = await tx.store.list('tasks', { where: { world_id: world.id, seat: task.seat, kind: 'turn', round: { gt: task.round - threshold }, status: 'done' } });
  if (before.length < threshold - 1 || !before.every((row) => text(row.result.action) === said)) return;
  await raiseAlert(tx, { rule: 'repetition', world_id: world.id, task_id: task.id, key_id: who.key_id, summary: `${name}連續 ${threshold} 回合說了一樣的話。`, detail: { text: forPeople(said, await namesOf(tx.store, world.id)) } });
}

// Who answered. `client` and `model` are what the sender says about itself, so they may be null.
export const originOf = (who) => ({ via: who.via, client: who.client ?? null, model: who.model ?? null, key_id: who.key_id ?? null });

async function decisionData(tx, task, action, who) {
  const { memory_version: pinned } = await tx.store.get('seats', { world_id: task.world_id, seat: task.seat });
  // Record the memory the AI was actually given, even if a newer version was approved meanwhile.
  const memory = await memoryFor(tx.store, task.resident_id, (who.key_id && task.memory_version) || pinned);
  return { seat: task.seat, resident_id: task.resident_id, task_id: task.id, action, ...originOf(who), memory_version: memory.id, memory_hash: memory.hash };
}

export const closedTask = (tx, who, result) => ({ status: 'done', claimed_by: null, lease_until: null, done_by: who.key_id ?? who.via, done_via: who.via, done_client: who.client ?? null, done_model: who.model ?? null, result, updated_at: tx.at });

export async function leaseUntil(tx) {
  return isoTime(tx.now + (await readOptions(tx.store)).lease_minutes * 60_000);
}

async function logAction(tx, { world, task, action, who }, kind, extra = {}) {
  const forced = who.forced ? { forced: true } : {};
  tx.event(world.id, { round: world.round, kind, actor: who.actor, data: { ...(await decisionData(tx, task, action, who)), ...forced, ...extra } });
  if (who.forced) return;
  const { name } = await tx.store.get('residents', { id: task.resident_id });
  await scanText(tx, { value: action, world_id: world.id, task_id: task.id, key_id: who.key_id ?? null, who: name });
  await scanRepetition(tx, world, { task, action, who, name });
}

async function applyStep(tx, { world, task, action, who, seen }) {
  const template = templateById(world.template);
  const steps = task.result?.steps ?? [];
  const number = steps.length + 1;
  const outcome = template.step(world.state, task.seat, action, rngFor(world.seed, `step:${task.seat}:${number}`));
  world.state = outcome.state;
  tx.saveWorld(world);
  await logAction(tx, { world, task, action, who }, 'step', { step: number, observation: outcome.observation, done: outcome.done, state_hash: await hashOf(world.state) });
  const result = { steps: [...steps, { action, observation: outcome.observation }], ended: outcome.done, ...(outcome.done ? { packet: seen } : {}) };
  const held = who.key_id
    ? { status: 'claimed', claimed_by: who.key_id, last_key: who.key_id, lease_until: await leaseUntil(tx), result, updated_at: tx.at }
    : { result, updated_at: tx.at };
  tx.update('tasks', asRead(task), outcome.done ? closedTask(tx, who, result) : held);
  if (!template.awake(world.state).length) endWorld(tx, world, SYSTEM, 'complete');
  return { step: number, observation: outcome.observation, done: Boolean(outcome.done), ended: outcome.done };
}

async function applyDecision(tx, { world, task, action, who, seen }) {
  tx.update('tasks', asRead(task), closedTask(tx, who, { action, packet: seen }));
  tx.saveWorld(world);
  await logAction(tx, { world, task, action, who }, 'decision');
  const waiting = await tx.store.count('tasks', { world_id: world.id, kind: 'turn', round: world.round, status: { in: ['open', 'claimed'] }, id: { ne: task.id } });
  if (!waiting) await roundCollected(tx, world, { decisions: { ...(await decisionsOf(tx.store, world)), [task.seat]: action }, actor: SYSTEM });
  return { step: null, observation: null, done: true, ended: 'recorded' };
}

export function requireRunning(world) {
  if (world.status === 'paused') throw new AeonError('world_paused');
  if (world.status !== 'running') throw new AeonError('world_not_running');
}

// The one path every decision takes, whoever sent it: an AI, a paste, the script or the admin.
// Returns a AeonError instead of throwing when the action itself is refused.
export async function applyAction(tx, { world, task, action, who }) {
  const template = templateById(world.template);
  const refused = template.check(world.state, task.seat, action);
  if (refused) return new AeonError('invalid_action', refused);
  // Kept with the answer, so the admin can later see what the resident saw when it decided.
  const seen = await buildPacket(tx.store, task);
  return (template.meta.mode === 'episode' ? applyStep : applyDecision)(tx, { world, task, action, who, seen });
}

// The admin closes a round without waiting: the missing decision counts as a pass.
export async function skipTurn(tx, { world, task, who }) {
  const action = { kind: 'pass' };
  tx.update('tasks', asRead(task), { ...closedTask(tx, who, { action, packet: await buildPacket(tx.store, task) }), status: 'skipped' });
  await logAction(tx, { world, task, action, who }, 'decision');
}

// Did the key that rules also decide for a resident this round? Allowed, but kept on the record.
const judgesItself = async (store, world, who) => Boolean(who.key_id)
  && (await store.count('tasks', { world_id: world.id, kind: 'turn', round: world.round, done_by: who.key_id })) > 0;

export async function applyRuling(tx, { world, task, ruling, who }) {
  const template = templateById(world.template);
  const refused = template.checkRuling(world.state, ruling);
  if (refused) return new AeonError('invalid_ruling', refused);
  tx.update('tasks', asRead(task), closedTask(tx, who, { ruling, packet: await buildPacket(tx.store, task) }));
  tx.event(world.id, { round: world.round, kind: 'ruling', actor: who.actor, data: { task_id: task.id, ruling, ...originOf(who), same_key_as_residents: await judgesItself(tx.store, world, who) } });
  await scanText(tx, { value: ruling, world_id: world.id, task_id: task.id, key_id: who.key_id ?? null, who: '主持人' });
  for (const flag of ruling.flags ?? []) {
    await raiseAlert(tx, { rule: 'host_flag', severity: 'warn', world_id: world.id, task_id: task.id, key_id: who.key_id ?? null, summary: `主持人提醒：${forPeople(flag, await namesOf(tx.store, world.id))}` });
  }
  await settleRound(tx, world, { decisions: await decisionsOf(tx.store, world), ruling, actor: SYSTEM });
  return { done: true };
}
