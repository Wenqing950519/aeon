// The agent API as one function, invoke(ctx, operation, { token, client, input }), so that HTTP,
// MCP or any other transport can expose the same operations with the same answers.
import { pauseWhenUnattended, raiseAlert } from './alerts.mjs';
import { canonical, sameValue } from './canonical.mjs';
import { applyAction, applyRuling, judgesItself, leaseUntil, requireRunning } from './engine.mjs';
import { AeonError, readable } from './errors.mjs';
import { sessionFor } from './exploration.mjs';
import { dailySpace } from './spaces.mjs';
import { GUIDE } from './guide.mjs';
import { isObject, readFlag, readInteger, readObject, readText, refuseGarbled } from './input.mjs';
import { authenticate, connect, isLifeKey, keepKeysOutOfContent, keyCovers } from './keys.mjs';
import { keyScope } from './life-scope.mjs';
import { proposeLesson } from './lessons.mjs';
import { lifeAvailability, lifeNext, lifeOnward, lifeYield } from './life-access.mjs';
import { lifeCommit } from './life-commit.mjs';
import { lifePrepare } from './life-prepare.mjs';
import { isSameReport } from './outcome.mjs';
import { canJoinWorld, isWorldFull } from './parallelism.mjs';
import { basisNow, buildPacket } from './packet.mjs';
import { awaitingReflection, checkReflection, nextReflection } from './reflection.mjs';
import { noteVisit } from './rhythm.mjs';
import { forPeople, namesOf } from './seats.mjs';
import { readAeonState, readOptions, readRuleSwitches, requireAeonActive } from './settings.mjs';
import { applyReport, returnExpiredTasks } from './tasks.mjs';
import { transact } from './tx.mjs';

const CALL_NEXT = 'Call next for another task, until nothing is waiting.';
// A conversation that has been one resident must not go on as somebody else.
const NOBODY = 'none';
const callNext = ({ resident_id: id }) => (id ? `Call next with "resident_id": "${id}" for your own next task. Another resident needs a conversation of its own.` : CALL_NEXT);

// Whose task is asked for: a resident's, nobody's (null), or anybody's (undefined).
function readWhose({ resident_id: id }) {
  if (id === undefined) return undefined;
  const whose = readText({ resident_id: id }, 'resident_id', { max: 40 });
  return whose === NOBODY ? null : whose;
}
const isTheirs = (task, whose) => whose === undefined || task.resident_id === whose;
const MAX_ACTION = 8000;
const MOST_NAMED = 200; // Residents a status names. `waiting` counts them all.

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
    await raiseAlert(tx, { rule: 'cross_seat_access', world_id: task.world_id, task_id: task.id, key_id: key.id, summary: `連線「${key.label}」只能扮演${mine.name}，卻想處理別人的任務「${task.title}」。` });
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
  const task = await tx.task(id);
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
    await raiseAlert(tx, { rule: 'invalid_actions', world_id: task.world_id, key_id: key.id, summary: `連線「${key.label}」在同一回合被退回 ${count} 次。`, detail: { text: `最後一次的原因：${reason}`, last_reason: error.message } });
  }
  return error;
}

// What this key could take right now, and the paused worlds that keep it from taking more.
async function outlook(store, key) {
  const waiting = { turn: 0, host: 0, assignment: 0 };
  const people = new Set();
  if (isLifeKey(key)) return { waiting, people, pausedWorlds: [] };
  const paused = new Map();
  const held = await store.countBy('tasks', 'world_id', { status: 'claimed' });
  const worlds = new Map((await store.list('worlds', { columns: ['id', 'name', 'status', 'limits'] })).map((world) => [world.id, world]));
  const note = (world) => { if (world?.status === 'paused') paused.set(world.id, { id: world.id, name: world.name }); };
  note(worlds.get(key.world_id));
  for (const task of await store.list('tasks', { where: { status: 'open' }, columns: ['kind', 'world_id', 'resident_id', 'round'] })) {
    if (!keyCovers(key, task) || await judgesItself(store, task, key.id)) continue;
    const world = worlds.get(task.world_id);
    note(world);
    if (world && isWorldFull(world, held.get(world.id) ?? 0)) continue;
    if (world && world.status !== 'running') continue;
    waiting[task.kind] += 1;
    if (task.resident_id) people.add(task.resident_id);
  }
  return { waiting, people, pausedWorlds: [...paused.values()] };
}

const countOf = ({ turn, host, assignment }) => turn + host + assignment;

// Whether an AI that asks how things are hears of something it could take now.
function isOffered({ paused, waiting, life }) {
  if (paused) return false;
  return life ? life.slots > 0 && life.ready + life.unconfirmed > 0 : countOf(waiting) > 0;
}

const STANDING = { draft: 'has not been started yet', limit_reached: 'has played all its rounds, and its page in AEON shows what came out', finished: 'is over' };
const WAITS_FOR = {
  collecting: 'other residents to decide', hosting: 'the host to decide what happens',
  ready: 'the admin to settle the round', idle: 'the admin to start the next round',
};

// The world a connection works in: the one it is limited to, or the running one in which its resident sits.
async function worldOf(store, { world_id: id, resident_id: resident }) {
  if (id) return store.get('worlds', { id });
  const seats = resident ? await store.list('seats', { where: { resident_id: resident }, order: '-rowid', limit: 50, columns: ['world_id'] }) : [];
  const [world = null] = await store.list('worlds', { where: { id: { in: seats.map((seat) => seat.world_id) }, status: 'running' }, limit: 1 });
  return world;
}

// Whoever reads "nothing is waiting" stops, and the person has to hear from it when to ask again.
async function nothingNow(store, key, whose) {
  const world = await worldOf(store, key);
  const stands = world && (STANDING[world.status] ?? `is in round ${world.round} of ${world.limits.max_rounds} and waits for ${WAITS_FOR[world.round_status]}`);
  return `Nothing is waiting for ${whose ? 'you' : 'this key'} now. ${world ? `The world "${world.name}" ${stands}. ` : ''}Stop here and tell the person, so that they know when to ask you again. Do not poll in a loop.`;
}

function adviseStatus({ paused, held, waiting, pausedWorlds, nothing }) {
  if (paused) return 'AEON is paused. Stop and tell the person.';
  if (held) return 'You already hold a task. Call next to see it again.';
  if (countOf(waiting)) return 'Call next to take a task.';
  if (pausedWorlds.length) return 'The world this key works in is paused, so there is nothing to take. Stop here, tell the person, and wait until they resume it.';
  return nothing;
}

async function status(ctx, key) {
  const { store } = ctx;
  const { paused } = await readAeonState(store);
  const current = isLifeKey(key) ? null : await heldBy(store, key);
  const held = await judgesItself(store, current, key.id) ? null : current;
  const { waiting, people, pausedWorlds } = await outlook(store, key);
  const { name, name_en: nameEn } = await readOptions(store);
  const daily = isLifeKey(key) ? await lifeAvailability(ctx, key, paused) : null;
  const reflections = daily ? 0 : await store.count('tasks', awaitingReflection(key));
  await noteVisit(ctx, key, { offered: isOffered({ paused, waiting, life: daily?.life }) });
  return {
    aeon: { name, name_en: nameEn, paused },
    key: { label: key.label, scope: keyScope(key), expires_at: key.expires_at },
    current_task: held ? { id: held.id, kind: held.kind, title: held.title, lease_until: held.lease_until } : null,
    waiting,
    ...(people.size && { waiting_residents: [...people].slice(0, MOST_NAMED) }),
    paused_worlds: pausedWorlds,
    ...(reflections && { pending_reflections: reflections }),
    ...daily ?? { next_steps: adviseStatus({ paused, held, waiting, pausedWorlds, nothing: await nothingNow(store, key) }) },
  };
}

const REPORT = (task) => ({ method: 'POST', path: '/agent/v1/report', body: { task_id: task.id, report: '<an object shaped like report_format>' } });

// The step number makes a repeated call safe, so an AI that copies the block sends it without being told.
const SUBMIT = {
  turn: (task, { next_step: step }) => ({ method: 'POST', path: '/agent/v1/act', body: { task_id: task.id, ...(step ? { step } : {}), action: '<one action object, shaped like an example in actions>' } }),
  host: REPORT,
  assignment: REPORT,
};

const PACKET_STEPS = {
  turn: 'You are the resident in "you". Decide for yourself, then send exactly one action with act.',
  host: 'Decide what happens. You may make up what the setting leaves open, as long as it fits what happened before. Then send your ruling with report.',
  assignment: 'Do the work in the brief, then send it with report.',
};

async function pickTask(tx, key, whose) {
  const unavailable = new Set();
  for (const task of await tx.store.list('tasks', { where: { status: 'open' } })) {
    if (!isTheirs(task, whose) || unavailable.has(task.world_id) || !keyCovers(key, task) || await judgesItself(tx.store, task, key.id)) continue;
    if (!task.world_id || await canJoinWorld(tx, await tx.world(task.world_id))) return task;
    unavailable.add(task.world_id);
  }
  return null;
}

// A lease from before host separation must go back to the queue without waiting for expiry.
function returnHost(tx, task) {
  tx.update('tasks', { id: task.id, status: 'claimed', claimed_by: task.claimed_by },
    { status: 'open', claimed_by: null, lease_until: null, updated_at: tx.at });
}

async function claim(tx, key, whose) {
  await requireAeonActive(tx);
  await requireKey(tx, key);
  let held = await heldBy(tx.store, key);
  if (await judgesItself(tx.store, held, key.id)) {
    returnHost(tx, held);
    held = null;
  }
  if (held && !isTheirs(held, whose)) throw new AeonError('holds_other');
  const task = held ?? await pickTask(tx, key, whose);
  if (!task) {
    if (key.world_id) await activeWorld(tx, { world_id: key.world_id });
    return null;
  }
  await activeWorld(tx, task);
  tx.update('tasks', { id: task.id, status: task.status, updated_at: task.updated_at }, {
    status: 'claimed', claimed_by: key.id, last_key: key.id, lease_until: await leaseUntil(tx),
    attempts: task.attempts + (held ? 0 : 1), memory_version: null, profile_version: null, ...await basisNow(tx.store, task), updated_at: tx.at,
  });
  return task.id;
}

async function next(ctx, key, input) {
  const whose = readWhose(input);
  if (readFlag(input, 'reflection')) {
    return transact(ctx, async (tx) => {
      await requireAeonActive(tx);
      await requireKey(tx, key);
      const reflection = await nextReflection(tx, key, whose);
      return { task: null, reflection, next_steps: reflection
        ? 'Reflect only on the supplied result. Call lesson with reflection=true, task_id and text or skip=true.'
        : 'No result is ready. Do not poll.' };
    });
  }
  const id = await transact(ctx, (tx) => claim(tx, key, whose));
  if (!id) return { task: null, next_steps: await nothingNow(ctx.store, key, whose) };
  const task = await ctx.store.get('tasks', { id });
  const packet = await buildPacket(ctx.store, task);
  return { ...packet, submit: SUBMIT[task.kind](task, packet), next_steps: PACKET_STEPS[task.kind] };
}

function actReceipt(task, { step, observation, done, ended, reflect }, replayed) {
  const reached = ended === 'step_limit' ? 'You reached the step limit, so this task is closed. ' : '';
  const timing = step ? 'If' : 'After settlement, if';
  return {
    accepted: true, replayed, task_id: task.id, done,
    ...((reflect || task.review === 'reflect') && { reflection_pending: true }),
    ...(step ? { step, observation } : {}),
    next_steps: done ? `${reached}Recorded. ${timing} you learned something worth keeping, send it with lesson and task_id ${task.id}. ${callNext(task)}` : `Read the observation, then send your next action with act and "step": ${step + 1}.`,
  };
}

// A repeated request gets the first answer again; anything else about a finished step is refused.
function replayTurn(task, action, step) {
  const done = task.status === 'done';
  const steps = task.result?.steps ?? (done ? null : []);
  if (!steps) {
    if (!sameValue(task.result.action, action)) throw new AeonError('already_submitted');
    return actReceipt(task, { done: true, ended: 'recorded' }, true);
  }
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
  const who = { ...whoIs(key, input), reflect: readFlag(input, 'reflect') };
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
    const receipt = (replayed) => ({ accepted: true, replayed, task_id: id, done: true, next_steps: `Recorded. ${callNext(task)}` });
    if (task.status === 'done' && task.done_by === key.id) {
      const isSame = task.kind === 'host' ? sameValue(task.result.ruling, sent) : await isSameReport(task.result, sent);
      if (isSame) return receipt(true);
      throw new AeonError('already_submitted');
    }
    if (task.claimed_by !== key.id && await judgesItself(tx.store, task, key.id)) throw new AeonError('host_conflict');
    requireHold(key, task);
    if (task.kind === 'assignment') {
      await applyReport(tx, { task, report: sent, who });
      return receipt(false);
    }
    requireRunning(world);
    const outcome = await applyRuling(tx, { world, task, ruling: sent, who });
    if (outcome.code === 'host_conflict') {
      returnHost(tx, task);
      return outcome;
    }
    return outcome instanceof AeonError ? countInvalid(tx, { key, task, error: outcome }) : receipt(false);
  });
}

// The task named in the request, or the last one this key finished. Only whoever handed a task back can say what was
// learned from it: a task given up or timed out will be done by somebody else.
async function finishedTask(tx, key, input) {
  await requireAeonActive(tx);
  const id = readText(input, 'task_id', { max: 40, fallback: input.reflection === true ? undefined : null });
  const mine = { last_key: key.id, done_by: key.id, status: 'done' };
  const [last] = id ? [] : await tx.store.list('tasks', { where: mine, order: '-updated_at', limit: 1 });
  if (!id && !last) throw new AeonError(await heldBy(tx.store, key) ? 'lesson_early' : 'no_resident');
  const task = await reachTask(tx, key, id ?? last.id);
  if (task instanceof AeonError) return task;
  await activeWorld(tx, task);
  if (task.status === 'claimed' && task.claimed_by === key.id) throw new AeonError('lesson_early');
  if (task.status !== 'done' || task.done_by !== key.id) throw new AeonError('not_claimed');
  return task;
}

const lesson = (ctx, key, input) => transact(ctx, async (tx) => {
  const task = await finishedTask(tx, key, input);
  if (task instanceof AeonError) return task;
  const skip = readFlag(input, 'skip');
  const reflection = readFlag(input, 'reflection');
  if (skip && (!reflection || input.text !== undefined)) throw new AeonError('reflection_closed');
  await checkReflection(tx, task, skip);
  if (skip) return { accepted: true, skipped: true, replayed: task.review === 'skipped_reflection', task_id: task.id, next_steps: callNext(task) };
  const { id, status: state, replayed = false } = await proposeLesson(tx, { task, input, who: whoIs(key, input) });
  const outcome = { approved: 'Added to your memory.', rejected: 'The admin already turned this one down.' }[state] ?? 'Saved for the admin to review.';
  return { accepted: true, replayed, lesson_id: id, status: state, next_steps: `${outcome} ${callNext(task)}` };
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
  return { released: true, task_id: id, next_steps: 'The task is back in the queue for somebody else. Stop here and tell the person why.' };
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
  return { accepted: true, alert_id: alertId, next_steps: 'The admin will see it. Go on with what you were doing, or stop and tell the person.' };
});

const guide = async () => ({ guide: GUIDE, next_steps: 'Call status. Use life_next with a life key, otherwise next.' });

export function describeError(error) {
  const { status, code, message, fix } = readable(error);
  return { status, body: { error: { code, message, fix }, next_steps: fix } };
}

// With "next": true the answer to a finished task brings the following one along, for the same resident only. After a
// task that belongs to nobody it is one that belongs to nobody: a host who saw everything must not wake up as a resident.
// The answer is recorded by then, so whatever keeps the following task away must not look like a refusal of this one.
// What to do now stands in one place, at the end of the whole answer.
const goingOn = (handBack) => async (ctx, key, input) => {
  const isAsked = readFlag(input, 'next');
  const { next_steps: told, ...receipt } = await handBack(ctx, key, input);
  if (!isAsked || !receipt.done) return { ...receipt, next_steps: told };
  const { resident_id: whose } = await ctx.store.get('tasks', { id: receipt.task_id });
  const { next_steps: todo, ...following } = await next(ctx, key, { resident_id: whose ?? NOBODY }).catch((error) => describeError(error).body);
  const onward = following.task ? `The following task is in "next". ${todo}` : todo;
  return { ...receipt, next: { task: null, ...following }, next_steps: told.replace(callNext({ resident_id: whose }), () => onward) };
};

const lifeSave = async (ctx, key, input) => lifeOnward(ctx, key, await lifeCommit(ctx, key, input));

const OPERATIONS = { status, next, act: goingOn(act), report: goingOn(report), lesson, release, alert,
  life_next: lifeNext, life_prepare: lifePrepare, life_commit: lifeSave, life_yield: lifeYield };
// What an AI calls to be given something to do.
const ASKING = ['next', 'life_next'];

// Never let a second read of the clock turn a committed result (or a spent code) into a failed response.
async function withClock(ctx, id, answer) {
  if (id?.startsWith('timed_')) {
    try {
      answer.body.exploration = await sessionFor(ctx.space ? ctx : await dailySpace(ctx), id);
    } catch {
      answer.body.exploration = { id, status: 'unavailable', remaining_seconds: 0 };
    }
  }
  return answer;
}

// Returns { status, body }. `client` is the transport's own label (for HTTP, the User-Agent). It does not replace a name
// the tool gave itself, which a request without a body has no place for. The guide and connect need no key.
export async function invoke(ctx, operation, { token, client = null, input = {} }) {
  let id;
  try {
    if (operation === 'guide') return { status: 200, body: await guide() };
    if (!isObject(input)) throw new AeonError('invalid_json');
    keepKeysOutOfContent(input);
    refuseGarbled(input);
    const [named, label] = [typeof input.client === 'string' && input.client.trim() ? input.client : null, client].map((name) => name?.slice(0, 80) ?? null);
    if (operation === 'connect') {
      const body = await connect(ctx, input, named ?? label);
      return withClock(ctx, body.id, { status: 200, body });
    }
    const key = await authenticate(ctx, token, named, readText(input, 'model', { max: 80, fallback: null }), label);
    id = key.id;
    if (ASKING.includes(operation)) await noteVisit(ctx, key, { asks: true });
    await pauseWhenUnattended(ctx);
    await returnExpiredTasks(ctx);
    return withClock(ctx, id, { status: 200, body: await OPERATIONS[operation](ctx, key, input) });
  } catch (error) {
    return withClock(ctx, id, describeError(error));
  }
}
