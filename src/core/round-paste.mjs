// One pasted answer that decides for several residents of a round. Every decision is checked, applied and recorded like
// one that came alone. One that cannot be used leaves only its own resident waiting.
import { applyAction, applySteps, collectTogether, previousTurns, requireRunning } from './engine.mjs';
import { AeonError } from './errors.mjs';
import { findAnswer } from './find-answer.mjs';
import { isObject, onlyFields, readText, refuseGarbled } from './input.mjs';
import { memoryFor } from './memory.mjs';
import { MAX_REPORT, buildPacket } from './packet.mjs';
import { COPIED, PASTED, pasteAnswer, readSender, receiptBefore, requireWaiting, takeLesson, taskNamed, unpack, writtenFrom } from './paste.mjs';
import { actionsIn, describeSteps, isStepwise } from './pasted-steps.mjs';
import { namesOf } from './seats.mjs';
import { requireAeonActive } from './settings.mjs';
import { transact } from './tx.mjs';
import { templateById } from '../templates/index.mjs';
import { MAX_SEATS } from '../templates/shape.mjs';

const COPY_ROUND = '請再複製一次，把新的內容貼給 AI，繼續後面的步驟。';

function readPeople(input) {
  const { people } = input;
  if (!Array.isArray(people) || !people.length || people.length > MAX_SEATS || !people.every(isObject)) {
    throw new AeonError('invalid_input', { field: 'people', zh: '要寫明是哪幾件任務。', en: 'must list the tasks this answer is for' });
  }
  return people.map((entry) => {
    onlyFields(entry, ['task_id', ...COPIED]);
    return { ...entry, task_id: readText(entry, 'task_id', { max: 40 }) };
  });
}

// Each resident's own answer, by the code. A chat AI that wrote names instead is understood as long as they are clear.
function shareOut(text, seats, names) {
  const { answer, problem } = findAnswer(text, 'round', { marker: seats.join('|') });
  if (problem) throw new AeonError(problem);
  if (!isObject(answer)) {
    refuseGarbled({ text });
    throw new AeonError('no_answer_found');
  }
  const isAlone = (seat) => seats.filter((other) => names[other] === names[seat]).length === 1;
  const shares = new Map(seats.map((seat) => [seat, answer[seat] ?? (isAlone(seat) ? answer[names[seat]] : undefined)]));
  if ([...shares.values()].every((share) => !isObject(share))) throw new AeonError('no_answer_found');
  return shares;
}

const refusal = ({ zh }) => ({ accepted: false, message: zh });

// What `batch` holds when a person carries answers: every resident as they were when the text was copied.
async function readBatch(tx, world, names) {
  const packets = new Map();
  const memory = new Map();
  return {
    names, memory, prior: await previousTurns(tx.store, world), decisions: {},
    packet: (task) => packets.get(task.id),
    async take(task, who) {
      memory.set(task.resident_id, await memoryFor(tx.store, task.resident_id, who.basis.memory_version));
      packets.set(task.id, await buildPacket(tx.store, task, who));
    },
  };
}

async function applyShare(tx, { world, task, answer, who, batch }) {
  if (!isStepwise(task, world)) {
    const outcome = await applyAction(tx, { world, task, action: answer, who, batch });
    return outcome instanceof AeonError ? outcome : { done: true, refused: false, steps: null, message: null };
  }
  const actions = actionsIn(answer);
  const taken = await applySteps(tx, { world, task, actions, who, batch });
  return taken instanceof AeonError ? taken : describeSteps(templateById(world.template), { taken, sent: actions.length, copyAgain: COPY_ROUND });
}

// One resident: the receipt, or why this one still waits.
async function takeShare(tx, { world, task: asked, share, sender, entry, batch }) {
  const { answer, lesson, code } = isObject(share) ? unpack(share) : {};
  const task = await taskNamed(tx, asked, code);
  requireWaiting(task);
  if (!answer) return { accepted: false, message: '回答裡沒有寫到這一位。' };
  refuseGarbled(answer);
  const { step, basis } = await writtenFrom(tx.store, task, { code, input: entry, answer, world });
  const before = await receiptBefore(tx, { task, answer, lesson, step, world, copyAgain: COPY_ROUND, isEarlier: task !== asked });
  if (before) return { task_id: task.id, round: task.round, ...before };
  const who = { ...sender, basis };
  await batch.take(task, who);
  const outcome = await applyShare(tx, { world, task, answer, who, batch });
  if (outcome instanceof AeonError) return refusal(outcome);
  const proposal = { task, lesson, who, done: outcome.done };
  const learning = isStepwise(task, world) ? await takeLesson(tx, proposal) : { proposal };
  return { accepted: true, replayed: false, answer, ...outcome, ...learning };
}

// One who cannot be served leaves the others alone. A question about the text concerns the whole answer.
const unlessAsked = (error) => {
  if (!(error instanceof AeonError) || error.code === 'which_copy') throw error;
  return refusal(error);
};

async function pasteForAll(ctx, id, { text, people, sender, said }) {
  return transact(ctx, async (tx) => {
    await requireAeonActive(tx);
    const world = await tx.world(id);
    const tasks = [];
    for (const { task_id: taskId } of people) {
      const task = await tx.task(taskId);
      if (task.world_id !== id || task.kind !== 'turn') throw new AeonError('not_found', { zh: '任務', en: 'task' });
      tasks.push(task);
    }
    const names = await namesOf(tx.store, id);
    const shares = shareOut(text, tasks.map(({ seat }) => seat), names);
    if (tasks.some(({ status }) => status === 'open')) requireRunning(world);
    const batch = await readBatch(tx, world, names);
    const results = [];
    const deferred = [];
    for (const [index, task] of tasks.entries()) {
      const place = { task_id: task.id, round: task.round, seat: task.seat, resident_id: task.resident_id, name: names[task.seat] };
      const share = { world, task, share: shares.get(task.seat), sender, entry: { ...people[index], written_from: said }, batch };
      const { proposal, ...outcome } = await takeShare(tx, share).catch(unlessAsked);
      const result = { ...place, ...outcome };
      results.push(result);
      if (proposal) deferred.push({ result, proposal });
    }
    const answered = results.filter(({ accepted, replayed }) => accepted && !replayed).map(({ task_id: taskId }) => taskId);
    if (templateById(world.template).meta.mode === 'rounds') await collectTogether(tx, world, { decisions: batch.decisions, answered });
    // All new decisions in this batch see the same settlement. Replays already have their original receipts.
    for (const { result, proposal } of deferred) Object.assign(result, await takeLesson(tx, proposal));
    return { world_id: id, round: tasks[0].round, results };
  });
}

// One task needs no codes: its text and its answer are those of a task that is carried alone.
export async function pasteRound(ctx, id, input) {
  onlyFields(input, [...PASTED, 'people']);
  const people = readPeople(input);
  const text = readText(input, 'text', { max: MAX_REPORT });
  const { written_from: said } = input;
  if (people.length > 1) return pasteForAll(ctx, id, { text, people, said, sender: { ...readSender(input), together: people.length } });
  const [{ task_id: taskId, ...copied }] = people;
  const task = await ctx.store.get('tasks', { id: taskId });
  if (task?.world_id !== id) throw new AeonError('not_found', { zh: '任務', en: 'task' });
  const names = await namesOf(ctx.store, id);
  const result = await pasteAnswer(ctx, taskId, { text, ai_label: input.ai_label, written_from: said, ...copied });
  const { round } = result.task_id === taskId ? task : await ctx.store.get('tasks', { id: result.task_id });
  return { world_id: id, round: task.round, results: [{ round, seat: task.seat, resident_id: task.resident_id, name: names[task.seat] ?? null, ...result }] };
}
