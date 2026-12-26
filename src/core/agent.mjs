// The agent API as one function, invoke(ctx, operation, { token, client, input }), so that HTTP,
// MCP or any other transport can expose the same operations with the same answers.
import { pauseWhenUnattended, raiseAlert } from './alerts.mjs';
import { canonical, sameValue } from './canonical.mjs';
import { applyAction, applyRuling, leaseUntil, requireRunning } from './engine.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { GUIDE } from './guide.mjs';
import { isObject, readInteger, readObject, readText } from './input.mjs';
import { authenticate, keyCovers } from './keys.mjs';
import { proposeLesson } from './lessons.mjs';
import { buildPacket } from './packet.mjs';
import { forPeople, namesOf } from './seats.mjs';
import { readAeonState, readOptions, readRuleSwitches, requireAeonActive } from './settings.mjs';
import { applyReport, returnExpiredTasks } from './tasks.mjs';
import { transact } from './tx.mjs';

const CALL_NEXT = 'Call next (POST /agent/v1/next) for another task, or stop here.';
const MAX_ACTION = 8000;

const whoIs = (key, input) => ({
  actor: { kind: 'key', id: key.id },
  via: 'ai',
  key_id: key.id,
  client: readText(input, 'client', { max: 80, fallback: null }),
  model: readText(input, 'model', { max: 80, fallback: null }),
});

const heldBy = (store, key) => store.get('tasks', { claimed_by: key.id, status: 'claimed' });

// The world a task belongs to, refused while paused. The commit fails if a pause lands meanwhile.
async function activeWorld(tx, task) {
  if (!task.world_id) return null;
  const world = await tx.world(task.world_id);
  if (world.status === 'paused') throw new AeonError('world_paused');
  tx.require('worlds', { id: world.id, status: world.status });
  return world;
}

// A key that stands for one resident and reaches for anything else is the serious case.
async function refuseScope(tx, key, task) {
  if (key.scope === 'resident') {
    const mine = await tx.store.get('residents', { id: key.resident_id });
    await raiseAlert(tx, { rule: 'cross_seat_access', world_id: task.world_id, task_id: task.id, key_id: key.id, summary: `只能代表${mine.name}的鑰匙「${key.label}」，試圖處理別人的任務「${task.title}」。` });
  }
  return new AeonError('out_of_scope');
}

// The key as it is now. Taking it back, or counting another strike, while the command runs makes it run again.
async function requireKey(tx, { id }) {
  const key = await tx.store.get('keys', { id });
  if (!key || key.revoked_at) throw new AeonError('key_revoked');
  tx.require('keys', { id, revoked_at: null });
  return key;
}

// Loads a task this key may touch. Returns a AeonError when the refusal must be recorded.
async function reachTask(tx, key, id) {
  await requireAeonActive(tx);
  await requireKey(tx, key);
  const task = mustFind(await tx.store.get('tasks', { id }), 'task');
  if (!keyCovers(key, task)) return refuseScope(tx, key, task);
  return task;
}

// Only the key that holds a task may answer it. After a release, a pause or a missed deadline the
// task belongs to nobody until someone calls next.
function requireHold(key, task) {
  if (task.status === 'claimed' && task.claimed_by === key.id) return;
  if (task.status === 'claimed') throw new AeonError('claimed_by_other');
  if (task.status === 'done') throw new AeonError('already_submitted');
  if (task.status !== 'open') throw new AeonError('task_closed');
  throw new AeonError('not_claimed');
}

async function countInvalid(tx, { key, task, error }) {
  const { strikes } = await requireKey(tx, key);
  const same = strikes?.world_id === task.world_id && strikes?.round === task.round;
  const count = (same ? strikes.count : 0) + 1;
  tx.update('keys', { id: key.id, strikes }, { strikes: { world_id: task.world_id, round: task.round, count } });
  const reason = forPeople(error.zh, await namesOf(tx.store, task.world_id));
  tx.event(task.world_id, { round: task.round, kind: 'action_refused', actor: { kind: 'key', id: key.id }, data: { task_id: task.id, seat: task.seat, resident_id: task.resident_id, reason: error.message, reason_zh: reason } });
  const { threshold } = (await readRuleSwitches(tx.store)).invalid_actions;
  if (count >= threshold) {
    await raiseAlert(tx, { rule: 'invalid_actions', world_id: task.world_id, key_id: key.id, summary: `鑰匙「${key.label}」在同一回合被退回 ${count} 次。`, detail: { text: `最後一次的原因：${reason}`, last_reason: error.message } });
  }
  return error;
}

// What this key could take right now, and the paused worlds that keep it from taking more.
async function outlook(store, key) {
  const waiting = { turn: 0, host: 0, assignment: 0 };
  const paused = new Map();
  const worlds = new Map((await store.list('worlds', { columns: ['id', 'name', 'status'] })).map((world) => [world.id, world]));
  const note = (world) => { if (world?.status === 'paused') paused.set(world.id, { id: world.id, name: world.name }); };
  note(worlds.get(key.world_id));
  for (const task of await store.list('tasks', { where: { status: 'open' }, columns: ['kind', 'world_id', 'resident_id'] })) {
    if (!keyCovers(key, task)) continue;
    const world = worlds.get(task.world_id);
    note(world);
    if (!world || world.status === 'running') waiting[task.kind] += 1;
  }
  return { waiting, pausedWorlds: [...paused.values()] };
}

function adviseStatus({ paused, held, waiting, pausedWorlds }) {
  if (paused) return 'AEON is paused. Stop and tell the person.';
  if (held) return 'You already hold a task. Call next to see it again.';
  if (waiting.turn + waiting.host + waiting.assignment) return 'Call next (POST /agent/v1/next) to take a task.';
  if (pausedWorlds.length) return 'The world this key works in is paused, so there is nothing to take. Stop here, tell the person, and wait until they resume it.';
  return 'Nothing is waiting for this key right now. Stop here and tell the person.';
}

async function status(ctx, key) {
  const { store } = ctx;
  const { paused } = await readAeonState(store);
  const held = await heldBy(store, key);
  const { waiting, pausedWorlds } = await outlook(store, key);
  const { name, name_en: nameEn } = await readOptions(store);
  return {
    aeon: { name, name_en: nameEn, paused },
    key: { label: key.label, scope: { type: key.scope, world_id: key.world_id, resident_id: key.resident_id }, expires_at: key.expires_at },
    current_task: held ? { id: held.id, kind: held.kind, title: held.title, lease_until: held.lease_until } : null,
    waiting,
    paused_worlds: pausedWorlds,
    next_steps: adviseStatus({ paused, held, waiting, pausedWorlds }),
  };
}

const SUBMIT = {
  turn: (task) => ({ method: 'POST', path: '/agent/v1/act', body: { task_id: task.id, action: '<one action object, shaped like an example in actions>' } }),
  host: (task) => ({ method: 'POST', path: '/agent/v1/report', body: { task_id: task.id, report: '<an object shaped like report_format>' } }),
  assignment: (task) => ({ method: 'POST', path: '/agent/v1/report', body: { task_id: task.id, report: '<an object shaped like report_format>' } }),
};

const PACKET_STEPS = {
  turn: 'Decide as this resident, then send exactly one action with POST /agent/v1/act.',
  host: 'Decide what happens, then send your ruling with POST /agent/v1/report.',
  assignment: 'Do the work in the brief, then send it with POST /agent/v1/report.',
};

async function pickTask(tx, key) {
  for (const task of await tx.store.list('tasks', { where: { status: 'open' } })) {
    if (!keyCovers(key, task)) continue;
    if (!task.world_id || (await tx.world(task.world_id)).status === 'running') return task;
  }
  return null;
}

async function claim(tx, key) {
  await requireAeonActive(tx);
  await requireKey(tx, key);
  const held = await heldBy(tx.store, key);
  const task = held ?? await pickTask(tx, key);
  if (!task) {
    if (key.world_id) await activeWorld(tx, { world_id: key.world_id });
    return null;
  }
  await activeWorld(tx, task);
  const seat = task.seat && await tx.store.get('seats', { world_id: task.world_id, seat: task.seat });
  const resident = task.resident_id && await tx.store.get('residents', { id: task.resident_id });
  tx.update('tasks', { id: task.id, status: task.status, updated_at: task.updated_at }, {
    status: 'claimed', claimed_by: key.id, last_key: key.id, lease_until: await leaseUntil(tx),
    attempts: task.attempts + (held ? 0 : 1), memory_version: seat?.memory_version ?? resident?.head_version ?? null, updated_at: tx.at,
  });
  return task.id;
}

async function next(ctx, key) {
  const id = await transact(ctx, (tx) => claim(tx, key));
  if (!id) return { task: null, next_steps: 'Nothing is waiting for this key. Stop here and tell the person; do not poll in a loop.' };
  const task = await ctx.store.get('tasks', { id });
  return { ...(await buildPacket(ctx.store, task)), submit: SUBMIT[task.kind](task), next_steps: PACKET_STEPS[task.kind] };
}

function actReceipt(task, { step, observation, done, ended }, replayed) {
  const reached = ended === 'step_limit' ? 'You reached the step limit, so this task is closed. ' : '';
  return {
    accepted: true, replayed, task_id: task.id, done,
    ...(step ? { step, observation } : {}),
    next_steps: done ? `${reached}Recorded. If this resident learned something worth keeping, POST /agent/v1/lesson with task_id ${task.id}. ${CALL_NEXT}` : `Read the observation, then send step ${step + 1} with POST /agent/v1/act.`,
  };
}

// A repeated request gets the first answer again; anything else about a finished step is refused.
function replayTurn(task, action, step) {
  const steps = task.result?.steps;
  if (!steps) {
    if (task.status !== 'done') return null;
    if (!sameValue(task.result.action, action)) throw new AeonError('already_submitted');
    return actReceipt(task, { done: true, ended: 'recorded' }, true);
  }
  const done = task.status === 'done';
  const number = step ?? (done ? steps.length : steps.length + 1);
  if (number > steps.length) {
    if (done) throw new AeonError('already_submitted');
    if (number !== steps.length + 1) throw new AeonError('step_conflict', { step: number, expected: steps.length + 1 });
    return null;
  }
  const earlier = steps[number - 1];
  if (!sameValue(earlier.action, action)) throw new AeonError(done ? 'already_submitted' : 'step_conflict', { step: number, expected: steps.length + 1 });
  const last = done && number === steps.length;
  return actReceipt(task, { step: number, observation: earlier.observation, done: last, ended: last && task.result.ended }, true);
}

async function act(ctx, key, input) {
  const id = readText(input, 'task_id', { max: 40 });
  const action = readObject(input, 'action');
  const step = input.step === undefined ? null : readInteger(input, 'step', { min: 1, max: 1000 });
  if (canonical(action).length > MAX_ACTION) throw new AeonError('too_large');
  const who = whoIs(key, input);
  return transact(ctx, async (tx) => {
    const task = await reachTask(tx, key, id);
    if (task instanceof AeonError) return task;
    if (task.kind !== 'turn') throw new AeonError('wrong_operation', { kind: task.kind, use: 'report' });
    const world = await activeWorld(tx, task);
    if ((task.status === 'done' ? task.done_by : task.claimed_by) === key.id) {
      const replayed = replayTurn(task, action, step);
      if (replayed) return replayed;
    }
    requireHold(key, task);
    requireRunning(world);
    const receipt = await applyAction(tx, { world, task, action, who });
    if (receipt instanceof AeonError) return countInvalid(tx, { key, task, error: receipt });
    return actReceipt(task, receipt, false);
  });
}

async function report(ctx, key, input) {
  const id = readText(input, 'task_id', { max: 40 });
  const sent = readObject(input, 'report');
  const who = whoIs(key, input);
  return transact(ctx, async (tx) => {
    const task = await reachTask(tx, key, id);
    if (task instanceof AeonError) return task;
    if (task.kind === 'turn') throw new AeonError('wrong_operation', { kind: task.kind, use: 'act' });
    const world = await activeWorld(tx, task);
    const receipt = (replayed) => ({ accepted: true, replayed, task_id: id, done: true, next_steps: `Recorded. ${CALL_NEXT}` });
    if (task.status === 'done' && task.done_by === key.id) {
      if (sameValue(task.result.sent ?? task.result.ruling, sent)) return receipt(true);
      throw new AeonError('already_submitted');
    }
    requireHold(key, task);
    if (task.kind === 'assignment') {
      await applyReport(tx, { task, report: sent, who });
      return receipt(false);
    }
    requireRunning(world);
    const outcome = await applyRuling(tx, { world, task, ruling: sent, who });
    return outcome instanceof AeonError ? countInvalid(tx, { key, task, error: outcome }) : receipt(false);
  });
}

// The task named in the request, or the last one this key worked on.
async function workedOn(tx, key, input) {
  const id = readText(input, 'task_id', { max: 40, fallback: null });
  const [last] = id ? [] : await tx.store.list('tasks', { where: { last_key: key.id }, order: '-updated_at', limit: 1 });
  if (!id && !last) throw new AeonError('no_resident');
  const task = await reachTask(tx, key, id ?? last.id);
  if (!(task instanceof AeonError) && task.last_key !== key.id) throw new AeonError('not_claimed');
  return task;
}

const lesson = (ctx, key, input) => transact(ctx, async (tx) => {
  const task = await workedOn(tx, key, input);
  if (task instanceof AeonError) return task;
  await activeWorld(tx, task);
  const { id, status: state } = await proposeLesson(tx, { task, input, who: whoIs(key, input) });
  const outcome = state === 'approved' ? 'Added to this resident\'s memory.' : 'Saved for the admin to review.';
  return { accepted: true, lesson_id: id, status: state, next_steps: `${outcome} ${CALL_NEXT}` };
});

const release = (ctx, key, input) => transact(ctx, async (tx) => {
  await requireAeonActive(tx);
  const id = readText(input, 'task_id', { max: 40, fallback: null }) ?? (await heldBy(tx.store, key))?.id;
  if (!id) throw new AeonError('not_claimed');
  const task = await reachTask(tx, key, id);
  if (task instanceof AeonError) return task;
  await activeWorld(tx, task);
  if (task.status !== 'claimed' || task.claimed_by !== key.id) throw new AeonError('not_claimed');
  tx.update('tasks', { id, status: 'claimed', claimed_by: key.id }, { status: 'open', claimed_by: null, lease_until: null, updated_at: tx.at });
  return { released: true, task_id: id, next_steps: `The task is back in the queue. ${CALL_NEXT}` };
});

// Capped below "critical": an AI may warn, but only rules and people can stop a world.
const alert = (ctx, key, input) => transact(ctx, async (tx) => {
  await requireAeonActive(tx);
  const id = readText(input, 'task_id', { max: 40, fallback: null });
  const task = id && await reachTask(tx, key, id);
  if (task instanceof AeonError) return task;
  if (task) await activeWorld(tx, task);
  const names = task?.world_id ? await namesOf(tx.store, task.world_id) : {};
  const summary = forPeople(readText(input, 'summary', { max: 300 }), names);
  const detail = { text: forPeople(readText(input, 'detail', { max: 4000, fallback: '' }), names) };
  const alertId = await raiseAlert(tx, { rule: 'ai_report', severity: 'warn', world_id: task?.world_id ?? null, task_id: id, key_id: key.id, summary: `AI 回報：${summary}`, detail });
  return { accepted: true, alert_id: alertId, next_steps: `The admin will see it. ${CALL_NEXT}` };
});

const guide = async () => ({ guide: GUIDE, next_steps: 'Call status, then next.' });

const OPERATIONS = { status, next, act, report, lesson, release, alert };

export function describeError(error) {
  if (error instanceof AeonError) {
    const { code, message, fix } = error;
    return { status: error.status, body: { error: { code, message, fix }, next_steps: fix } };
  }
  console.error(error);
  return describeError(new AeonError('internal'));
}

// Returns { status, body }. `client` is the transport's own label (for HTTP, the User-Agent).
export async function invoke(ctx, operation, { token, client = null, input = {} }) {
  try {
    if (operation === 'guide') return { status: 200, body: await guide() };
    if (!isObject(input)) throw new AeonError('invalid_json');
    const named = typeof input.client === 'string' && input.client.trim() ? input.client : client;
    const key = await authenticate(ctx, token, named?.slice(0, 80), readText(input, 'model', { max: 80, fallback: null }));
    await pauseWhenUnattended(ctx);
    await returnExpiredTasks(ctx);
    return { status: 200, body: await OPERATIONS[operation](ctx, key, input) };
  } catch (error) {
    return describeError(error);
  }
}
