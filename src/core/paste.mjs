// Reads what a person pasted back from a chat AI and puts it through the same door as every other answer.
import { sameValue } from './canonical.mjs';
import { applyAction, applyRuling, applySteps, requireRunning } from './engine.mjs';
import { AeonError } from './errors.mjs';
import { findAnswer } from './find-answer.mjs';
import { allowLearning, profileAt } from './identity.mjs';
import { isObject, lengthOf, onlyFields, readInteger, readOption, readText, refuseGarbled } from './input.mjs';
import { proposeLesson } from './lessons.mjs';
import { isSameReport } from './outcome.mjs';
import { MAX_REPORT } from './packet.mjs';
import { actionsIn, describeSteps, isStepwise, stepsBefore } from './pasted-steps.mjs';
import { ADMIN, requireAeonActive } from './settings.mjs';
import { applyReport } from './tasks.mjs';
import { isFor, madeFromCode, readCode, textHistory } from './text-code.mjs';
import { transact } from './tx.mjs';
import { templateById } from '../templates/index.mjs';

export const PASTED = ['text', 'ai_label', 'written_from'];
export const COPIED = ['step', 'memory_version', 'profile_version'];

export const readSender = (input) => ({ actor: ADMIN, via: 'paste', client: readText(input, 'ai_label', { max: 80, fallback: null }), model: null });

// ---- What was pasted ----

// Next to the answer stand the name of the text it was written for, and perhaps a lesson. An AI that writes several steps
// may name the text in every one of them.
export function unpack({ lesson, for: named, ...answer }) {
  if (!Array.isArray(answer.steps)) return { answer, lesson, code: readCode(named) };
  const names = [named, ...answer.steps.map((step) => isObject(step) && step.for)];
  const steps = answer.steps.map((step) => (isObject(step) ? Object.fromEntries(Object.entries(step).filter(([field]) => field !== 'for')) : step));
  return { answer: { ...answer, steps }, lesson, code: names.map(readCode).find(Boolean) ?? null };
}

function plainReport(text) {
  const [first = text] = text.split('\n').map((line) => line.replace(/^[#>*\s-]+/, '').trim()).filter(Boolean);
  return { summary: [...first].slice(0, 1000).join(''), content: text };
}

const PARTS_TO_TAKE = ['all', 'answer'];
const SHOWN = 160;
const start = (value) => (typeof value === 'string' ? [...value.trim()].slice(0, SHOWN).join('') : '');
const lookAt = ({ summary, content }) => ({ summary: start(summary), content: start(content), length: lengthOf(typeof content === 'string' ? content : '') });

// A report may be ordinary writing, even when it contains a structured example. Ask before discarding any part of it.
function readReport(text, take, isMeant) {
  const { answer, problem, beside, lost } = findAnswer(text, 'assignment', { isMeant });
  const whole = plainReport(text);
  if (take === 'all' || (!problem && !answer)) {
    refuseGarbled({ text });
    if (answer && !beside && !lost) refuseGarbled(unpack(answer).answer);
    return { ...unpack(whole), left: 0 };
  }
  if (problem) throw new AeonError(problem);
  const left = lengthOf((beside + lost).replace(/\s/g, ''));
  if (left && take !== 'answer') throw new AeonError('which_part', { parts: { all: lookAt(whole), answer: lookAt(answer) } });
  const selected = unpack(answer);
  refuseGarbled(selected.answer);
  return { ...selected, left };
}

function readPasted(text, { task, world, take }) {
  const isMeant = (answer) => {
    const { code } = unpack(answer);
    return Boolean(code) && isFor(task, code);
  };
  if (task.kind === 'assignment') return readReport(text, take, isMeant);
  const { answer, problem } = findAnswer(text, world && isStepwise(task, world) ? 'steps' : task.kind, { isMeant });
  if (problem) throw new AeonError(problem);
  if (!answer) {
    refuseGarbled({ text });
    throw new AeonError('no_answer_found');
  }
  const selected = unpack(answer);
  refuseGarbled(selected.answer);
  return { ...selected, left: 0 };
}

// ---- What it was written from ----

const WAYS = ['now', 'before'];

// The task whose text the answer names. It can be the one of an earlier round, whose reply got lost: of that one AEON only
// tells what became of it. An answer to anything else has no business here.
export async function taskNamed(tx, task, code) {
  if (!code || isFor(task, code)) return task;
  const { world_id: world, kind, seat } = task;
  const others = world ? await tx.store.list('tasks', { where: { world_id: world, kind, ...(seat && { seat }) }, columns: ['id', 'round', 'status'] }) : [];
  const earlier = others.find((other) => isFor(other, code) && !['open', 'claimed'].includes(other.status));
  if (!earlier) throw new AeonError('answer_elsewhere', { other: 'task' });
  if (earlier.status !== 'done') throw new AeonError('task_closed', { round: earlier.round });
  return tx.task(earlier.id);
}

// The versions somebody sent along with an answer. Those left out are the ones of now.
async function readBasis(store, task, input, now) {
  if (!task.resident_id) return now;
  const memory = readText(input, 'memory_version', { max: 40, fallback: now.memory_version });
  const profile = readText(input, 'profile_version', { max: 64, fallback: now.profile_version });
  const known = await store.get('memory_versions', { id: memory, resident_id: task.resident_id })
    && await profileAt(store, await store.get('residents', { id: task.resident_id }), profile);
  if (!known) throw new AeonError('copy_again');
  return { memory_version: memory, profile_version: profile };
}

// Without a name the page can supply the newest step even for an old answer. Earlier step numbers
// still go to receiptBefore, which returns their receipt or refuses a different action.
function checkStep(task, world, step, answer) {
  const made = task.result?.steps?.length;
  if (!made || (step && step !== made + 1)) return;
  const same = stepsBefore(templateById(world.template), { task, actions: actionsIn(answer), anywhere: true });
  if (!step || same) {
    const why = same?.at(-1).step === made ? 'same' : 'earlier';
    throw new AeonError('which_copy', { why: same ? why : 'step', ways: ['now'] });
  }
}

// Complete numbers from the original text can still identify a single earlier copy after a refresh.
// Current or intermediate numbers only say what the person copied last.
const originalCopy = (input, { now, opened }) => input.memory_version === opened.memory_version
  && input.profile_version === opened.profile_version && !sameValue(now, opened);

const isList = (task, answer) => task.kind === 'assignment' && answer.memory_items?.length > 0;

// Which text the answer was written from: { step, basis }. The answer itself knows best, by the name of its text. After
// that the person who was asked, and then the page, when it knows which text was copied. A list takes the place of what
// the resident remembers, and a page only knows which text was copied last. So one that names no text counts as made
// from the oldest there was: whatever changed since is then shown before the list is used, and nothing gets lost unseen.
export async function writtenFrom(store, task, { code, input, answer, world }) {
  // A name without its step does not tell which step it was, so it is as good as none.
  if (code && (code.step || !(world && isStepwise(task, world)))) return madeFromCode(store, task, code);
  const step = input.step == null ? null : readInteger(input, 'step', { min: 1, max: 1000 });
  const said = input.written_from == null ? null : readOption(input, 'written_from', WAYS);
  const history = await textHistory(store, task);
  if (said === 'before') return { step, basis: history.opened };
  if (!said && isList(task, answer)) return { step, basis: history.opened, comparisonOnly: history.changed };
  const basis = await readBasis(store, task, input, history.now);
  if (!said && task.status !== 'done') {
    checkStep(task, world, step, answer);
    if (history.changed && !originalCopy(input, history)) {
      const { name } = await store.get('residents', { id: task.resident_id });
      throw new AeonError('which_copy', { why: 'resident', name, ways: WAYS });
    }
  }
  return { step, basis };
}

export function requireWaiting(task) {
  if (task.status === 'claimed') throw new AeonError('claimed_by_other');
  if (!['open', 'done'].includes(task.status)) throw new AeonError('task_closed');
}

// ---- One answer to one task ----

const tellLesson = ({ id, status, flags }) => ({ lesson: { id, status, flagged: flags.length > 0 }, lesson_note: null });

// The lesson is a bonus: whatever is wrong with it, the answer itself still counts. It is only taken at the end of the
// task. One from halfway could reach the memory at once, and with it whoever goes on with the same task.
export async function takeLesson(tx, { task, lesson, who, done, isAgain = false }) {
  if (lesson === undefined || lesson === null) return { lesson: null, lesson_note: null };
  const ignored = (why) => ({ lesson: null, lesson_note: `心得沒有收下：${why}回答不受影響。` });
  if (!task.resident_id) return ignored('這件任務沒有指定居民。');
  if (!done) return ignored('這件任務還沒做完，請在做完的那一次再寫。');
  if (typeof lesson !== 'string') return ignored('心得必須是一句文字。');
  if (!lesson.trim()) return ignored('心得是空的。');
  if (isAgain) {
    const kept = await tx.store.list('lessons', { where: { resident_id: task.resident_id } });
    const same = kept.find(({ source, text }) => source.task_id === task.id && text === lesson.trim());
    return same ? tellLesson(same) : ignored('同一份回答再交一次，不會再多收心得。');
  }
  try {
    refuseGarbled({ lesson });
    // A submitted turn may still be waiting for other decisions, a host or manual settlement.
    if (task.kind === 'turn' && !isStepwise(task, await tx.world(task.world_id)) && !tx.settled(task.world_id, task.round)) {
      await allowLearning(tx.store, task.resident_id);
      throw new AeonError('round_unsettled');
    }
    return tellLesson(await proposeLesson(tx, { task, input: { text: lesson }, who }));
  } catch (error) {
    if (!(error instanceof AeonError)) throw error;
    return ignored(error.zh);
  }
}

const TAKEN = { done: true, observation: null, refused: false, steps: null, message: '已收下這份回答。' };
const tellAgain = ({ round, isEarlier }) => ({ ...TAKEN, message: `${isEarlier ? `這是第 ${round} 回合的回答，` : '這份回答'}之前就收下了。` });

// A reply can get lost on its way back to the page, and the person then sends the same answer again. That is not a new
// step and not a second answer, and it is told as it was the first time. Null when the answer is a new one.
async function answeredBefore(task, { answer, step, world, copyAgain, isEarlier }) {
  const done = task.status === 'done';
  if (world && isStepwise(task, world)) {
    const made = task.result?.steps?.length ?? 0;
    if (!done && (!step || step === made + 1)) return null;
    const template = templateById(world.template);
    const actions = actionsIn(answer);
    const taken = stepsBefore(template, { task, step, actions });
    if (!taken) throw new AeonError(done ? 'already_submitted' : 'step_conflict', { step, expected: made + 1 });
    return describeSteps(template, { taken, sent: actions.length, copyAgain, isAgain: true, isOver: done });
  }
  if (!done) return null;
  const { action, ruling } = task.result ?? {};
  const isSame = task.kind === 'assignment' ? await isSameReport(task.result, answer) : sameValue(action ?? ruling, answer);
  if (task.done_via !== 'paste' || !isSame) throw new AeonError('already_submitted');
  return tellAgain({ round: task.round, isEarlier });
}

export async function receiptBefore(tx, { task, answer, lesson, ...about }) {
  const before = await answeredBefore(task, { answer, ...about });
  return before && { accepted: true, replayed: true, answer, ...before, ...await takeLesson(tx, { task, lesson, done: before.done, isAgain: true }) };
}

const tellLeft = (message, left) => (left ? `${message}有 ${left} 個字沒有放進報告。` : message);

async function applyPasted(tx, task, { answer, who, world, left }) {
  if (task.kind === 'assignment') {
    await applyReport(tx, { task, report: answer, who });
    return { ...TAKEN, message: tellLeft(TAKEN.message, left) };
  }
  requireRunning(world);
  if (isStepwise(task, world)) {
    const actions = actionsIn(answer);
    const taken = await applySteps(tx, { world, task, actions, who });
    return taken instanceof AeonError ? taken : describeSteps(templateById(world.template), { taken, sent: actions.length });
  }
  const outcome = task.kind === 'host' ? await applyRuling(tx, { world, task, ruling: answer, who }) : await applyAction(tx, { world, task, action: answer, who });
  return outcome instanceof AeonError ? outcome : TAKEN;
}

export async function pasteAnswer(ctx, id, input) {
  onlyFields(input, [...PASTED, ...COPIED, 'take']);
  const text = readText(input, 'text', { max: MAX_REPORT });
  const take = input.take == null ? null : readOption(input, 'take', PARTS_TO_TAKE);
  const sender = readSender(input);
  return transact(ctx, async (tx) => {
    await requireAeonActive(tx);
    const asked = await tx.task(id);
    const world = asked.world_id && await tx.world(asked.world_id);
    const full = asked.kind === 'assignment' && text !== input.text
      ? readText(input, 'text', { max: MAX_REPORT, keepWhitespace: true })
      : text;
    const { answer, lesson, code, left } = readPasted(full, { task: asked, world, take });
    const task = await taskNamed(tx, asked, code);
    requireWaiting(task);
    const { step, basis, comparisonOnly } = await writtenFrom(tx.store, task, { code, input, answer, world });
    const before = await receiptBefore(tx, { task, answer, lesson, step, world, isEarlier: task !== asked });
    if (before) return { task_id: task.id, ...before, message: tellLeft(before.message, left) };
    const who = { ...sender, basis, comparisonOnly };
    const outcome = await applyPasted(tx, task, { answer, who, world, left });
    if (outcome instanceof AeonError) return outcome;
    const finished = task.kind === 'assignment' ? { ...task, result: { report: answer } } : task;
    return { accepted: true, task_id: id, answer, replayed: false, ...outcome, ...await takeLesson(tx, { task: finished, lesson, who, done: outcome.done }) };
  });
}
