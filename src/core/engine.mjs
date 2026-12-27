// The world engine: opening rounds, applying decisions, settling, and stopping at the limit.
// Every function works on the world object cached in `tx`; the revision check at commit time
// serialises all writers of one world.
import { raiseAlert } from './alerts.mjs';
import { hashOf } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { memoryFor } from './memory.mjs';
import { outcomeOf } from './outcome.mjs';
import { basisOf, buildPacket } from './packet.mjs';
import { fold } from './pieces.mjs';
import { newId, seededRng } from './random.mjs';
import { scan, textsIn } from './rules.mjs';
import { decisionsOf, forPeople, namesOf } from './seats.mjs';
import { SYSTEM, readOptions, readRuleSwitches } from './settings.mjs';
import { isoTime } from './tx.mjs';
import { templateById } from '../templates/index.mjs';
import { compareSeats } from '../templates/shape.mjs';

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
  const rows = await tx.store.list('seats', { where: { world_id: world.id, seat: { in: seats } } });
  for (const { seat, resident_id: residentId } of rows.sort((a, b) => compareSeats(a.seat, b.seat))) {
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
  if (world.round_status !== 'idle') {
    tx.updateAny('tasks', { world_id: world.id, round: world.round, review: 'reflect' }, { review: null });
  }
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

export async function scanText(tx, { value, world_id: worldId, task_id: taskId, key_id: keyId, who, rules, roster }) {
  const names = roster ?? (worldId ? await namesOf(tx.store, worldId) : {});
  const shown = forPeople(textsIn(value, CODE_FIELDS).join('\n').slice(0, 5000), names).slice(0, 1000);
  const { found, isCut } = scan(textsIn(value), { rules });
  // This one has no switch: a text nobody checked to its end is always reported.
  if (isCut) await raiseAlert(tx, { rule: 'text_cut', severity: 'warn', world_id: worldId, task_id: taskId, key_id: keyId, summary: `${who}：內容太長，後面的部分沒有檢查。`, detail: { text: shown } });
  for (const rule of found) {
    await raiseAlert(tx, { rule, world_id: worldId, task_id: taskId, key_id: keyId, summary: `${who}${TEXT_ALERTS[rule]}`, detail: { text: shown } });
  }
}

// What the residents said in the last rounds, read once for a command that answers for several of them.
export async function previousTurns(store, world) {
  const { threshold } = (await readRuleSwitches(store)).repetition;
  if (world.round < threshold || !templateById(world.template).text) return new Map();
  const rows = await store.list('tasks', {
    where: { world_id: world.id, kind: 'turn', round: { gt: world.round - threshold }, status: 'done' },
    columns: ['seat', 'result'],
  });
  return Map.groupBy(rows, (row) => row.seat);
}

async function scanRepetition(tx, world, { task, action, who, name, batch }) {
  const { text } = templateById(world.template);
  const said = text?.(action);
  if (!said) return;
  const { threshold } = (await readRuleSwitches(tx.store)).repetition;
  if (task.round < threshold) return;
  const before = batch ? batch.prior.get(task.seat) ?? [] :
    await tx.store.list('tasks', { where: { world_id: world.id, seat: task.seat, kind: 'turn', round: { gt: task.round - threshold }, status: 'done' } });
  if (before.length < threshold - 1 || !before.every((row) => text(row.result.action) === said)) return;
  await raiseAlert(tx, { rule: 'repetition', world_id: world.id, task_id: task.id, key_id: who.key_id, summary: `${name}連續 ${threshold} 回合說了一樣的話。`, detail: { text: forPeople(said, batch?.names ?? await namesOf(tx.store, world.id)) } });
}

// Who answered. `client` and `model` are what the sender says about itself, so they may be null. `together`: one answer
// decided for so many residents at once, so whoever wrote it saw what each of them knows.
export const originOf = (who) => ({
  via: who.via, client: who.client ?? null, model: who.model ?? null, key_id: who.key_id ?? null, ...(who.together > 1 && { together: who.together }),
});

async function decisionData(tx, task, action, who, batch) {
  const pinned = batch ? null : await tx.store.get('seats', { world_id: task.world_id, seat: task.seat });
  // Record the memory the answer was made from, even if a newer version was approved meanwhile.
  const memory = batch?.memory.get(task.resident_id) ?? await memoryFor(tx.store, task.resident_id, basisOf(task, who).memory_version ?? pinned?.memory_version);
  return { seat: task.seat, resident_id: task.resident_id, task_id: task.id, action, ...originOf(who), memory_version: memory.id, memory_hash: memory.hash };
}

// seen: the packet the answer was made from. It is kept with the answer, so the admin can later see what the resident saw.
export async function closedTask(tx, who, { task, result, seen }) {
  return {
    status: 'done', claimed_by: null, lease_until: null, done_by: who.key_id ?? who.via, done_via: who.via, done_client: who.client ?? null, done_model: who.model ?? null,
    result: { ...result, ...await fold(tx, task, seen) }, outcome: outcomeOf(result), updated_at: tx.at, ...who.basis,
  };
}

export async function leaseUntil(tx) {
  return isoTime(tx.now + (await readOptions(tx.store)).lease_minutes * 60_000);
}

async function logAction(tx, { world, task, action, who, batch }, kind, extra = {}) {
  const forced = who.forced ? { forced: true } : {};
  tx.event(world.id, { round: world.round, kind, actor: who.actor, data: { ...(await decisionData(tx, task, action, who, batch)), ...forced, ...extra } });
  if (who.forced) return;
  const name = batch?.names[task.seat] ?? (await tx.store.get('residents', { id: task.resident_id })).name;
  await scanText(tx, { value: action, world_id: world.id, task_id: task.id, key_id: who.key_id ?? null, who: name, roster: batch?.names });
  await scanRepetition(tx, world, { task, action, who, name, batch });
}

async function keepSteps(tx, who, task) {
  tx.update('tasks', asRead(task), {
    result: task.result, outcome: outcomeOf(task.result), updated_at: tx.at,
    ...(who.key_id && { status: 'claimed', claimed_by: who.key_id, last_key: who.key_id, lease_until: await leaseUntil(tx) }),
  });
}

// ahead: this step was decided together with the one before it, so before anybody knew how that one went.
// more: other steps of this task follow in the same command. The task is written once, after the last of them, and the
// activity log keeps every step and hash.
async function applyStep(tx, { world, task, action, who, seen, batch, ahead = false, more = false }) {
  const template = templateById(world.template);
  const steps = task.result?.steps ?? [];
  const number = steps.length + 1;
  const outcome = template.step(world.state, task.seat, action, rngFor(world.seed, `step:${task.seat}:${number}`));
  world.state = outcome.state;
  tx.saveWorld(world);
  await logAction(tx, { world, task, action, who, batch }, 'step', { step: number, observation: outcome.observation, done: outcome.done, state_hash: await hashOf(world.state), ...(ahead && { ahead }) });
  task.result = { steps: [...steps, { action, observation: outcome.observation }], ended: outcome.done };
  if (outcome.done) tx.update('tasks', asRead(task), await closedTask(tx, who, { task, result: task.result, seen }));
  else if (!more) await keepSteps(tx, who, task);
  if (!template.awake(world.state).length) endWorld(tx, world, SYSTEM, 'complete');
  return { step: number, observation: outcome.observation, done: Boolean(outcome.done), ended: outcome.done };
}

async function applyDecision(tx, { world, task, action, who, seen, batch }) {
  const closed = await closedTask(tx, who, { task, result: { action }, seen });
  if (who.reflect && seen.you?.learning !== false) closed.review = 'reflect';
  tx.update('tasks', asRead(task), closed);
  tx.saveWorld(world);
  await logAction(tx, { world, task, action, who, batch }, 'decision');
  if (batch) batch.decisions[task.seat] = action;
  else {
    const waiting = await tx.store.count('tasks', { world_id: world.id, kind: 'turn', round: world.round, status: { in: ['open', 'claimed'] }, id: { ne: task.id } });
    if (!waiting) await roundCollected(tx, world, { decisions: { ...(await decisionsOf(tx.store, world)), [task.seat]: action }, actor: SYSTEM });
  }
  return { step: null, observation: null, done: true, ended: 'recorded', reflect: closed.review === 'reflect' };
}

// For a command that answered for several residents: the store still shows their tasks as waiting, so it names them.
export async function collectTogether(tx, world, { decisions, answered }) {
  if (!answered.length) return;
  const waiting = await tx.store.count('tasks', { world_id: world.id, kind: 'turn', round: world.round, status: { in: ['open', 'claimed'] }, id: { nin: answered } });
  if (!waiting) await roundCollected(tx, world, { decisions: { ...await decisionsOf(tx.store, world), ...decisions }, actor: SYSTEM });
}

export function requireRunning(world) {
  if (world.status === 'paused') throw new AeonError('world_paused');
  if (world.status !== 'running') throw new AeonError('world_not_running');
}

// The one path every decision takes, whoever sent it: an AI, a paste, the script or the admin.
// Returns a AeonError instead of throwing when the action itself is refused.
export async function applyAction(tx, { world, task, action, who, batch, ...step }) {
  const template = templateById(world.template);
  const refused = template.check(world.state, task.seat, action);
  if (refused) return new AeonError('invalid_action', refused);
  const seen = step.seen ?? (batch ? batch.packet(task) : await buildPacket(tx.store, task, who));
  return (template.meta.mode === 'episode' ? applyStep : applyDecision)(tx, { ...step, world, task, action, who, seen, batch });
}

// The first step that is not written the way the place reads it. Nothing of such an answer is used: a person who has to
// ask again should not have half a decision on the record.
function badStep(template, world, task, actions) {
  for (const [index, action] of actions.entries()) {
    const refused = template.check(world.state, task.seat, action);
    if (refused) return new AeonError('invalid_action', actions.length > 1 ? { ...refused, zh: `第 ${index + 1} 步：${refused.zh}` } : refused);
  }
  return null;
}

// Several steps that came in one answer. Each goes through the same door as a step sent on its own and is kept the same
// way. The first one the place turns down ends the answer, because what follows was decided without knowing that.
// Returns the steps that were done, or a AeonError when the answer itself is refused.
export async function applySteps(tx, { world, task, actions, who, batch }) {
  const template = templateById(world.template);
  const refused = badStep(template, world, task, actions);
  if (refused) return refused;
  const seen = batch ? batch.packet(task) : await buildPacket(tx.store, task, who);
  const taken = [];
  for (const written of actions) {
    const action = template.fillIn(task.result?.steps ?? [], written);
    const outcome = await applyAction(tx, { world, task, action, who, batch, seen, ahead: taken.length > 0, more: true });
    if (outcome instanceof AeonError) return outcome;
    taken.push({ action, ...outcome });
    if (outcome.done) return taken;
    if (template.refusedBecause(outcome.observation)) break;
  }
  await keepSteps(tx, who, task);
  return taken;
}

// The admin closes a round without waiting: the missing decision counts as a pass.
export async function skipTurn(tx, { world, task, who, batch }) {
  const action = { kind: 'pass' };
  tx.update('tasks', asRead(task), { ...await closedTask(tx, who, { task, result: { action }, seen: batch.packet(task) }), status: 'skipped' });
  await logAction(tx, { world, task, action, who, batch }, 'decision');
}

// Whom the admin did not wait for this round. In a hosted world that was decided before the host was asked.
async function skippedIn(store, { id, round }) {
  const rows = await store.list('tasks', { where: { world_id: id, kind: 'turn', round, status: 'skipped' }, columns: ['seat'] });
  return rows.map(({ seat }) => seat).sort(compareSeats);
}

// The host sees all private intentions. Check before sharing the packet and again before ruling.
export const judgesItself = async (store, task, keyId) => task?.kind === 'host' && Boolean(keyId)
  && (await store.count('tasks', { world_id: task.world_id, kind: 'turn', round: task.round, done_by: keyId })) > 0;

export async function applyRuling(tx, { world, task, ruling, who }) {
  if (await judgesItself(tx.store, task, who.key_id)) return new AeonError('host_conflict');
  const template = templateById(world.template);
  const refused = template.checkRuling(world.state, ruling);
  if (refused) return new AeonError('invalid_ruling', refused);
  tx.update('tasks', asRead(task), await closedTask(tx, who, { task, result: { ruling }, seen: await buildPacket(tx.store, task) }));
  tx.event(world.id, { round: world.round, kind: 'ruling', actor: who.actor, data: { task_id: task.id, ruling, ...originOf(who), same_key_as_residents: false } });
  await scanText(tx, { value: ruling, world_id: world.id, task_id: task.id, key_id: who.key_id ?? null, who: '主持人' });
  for (const flag of ruling.flags ?? []) {
    await raiseAlert(tx, { rule: 'host_flag', severity: 'warn', world_id: world.id, task_id: task.id, key_id: who.key_id ?? null, summary: `主持人提醒：${forPeople(flag, await namesOf(tx.store, world.id))}` });
  }
  await settleRound(tx, world, { decisions: await decisionsOf(tx.store, world), ruling, forced: await skippedIn(tx.store, world), actor: SYSTEM });
  return { done: true };
}
