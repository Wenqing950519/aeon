// Lessons: proposed on behalf of a resident, reviewed by the admin, then added to memory.
import { raiseAlert } from './alerts.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { allowLearning } from './identity.mjs';
import { lengthOf, onlyFields, readInteger, readList, readOption, readText } from './input.mjs';
import { appendLedger } from './ledgers.mjs';
import { proposalHash } from './life-history.mjs';
import { rowsById } from './lookup.mjs';
import { MEMORY_KINDS, changeMemory, memoryFor } from './memory.mjs';
import { newId } from './random.mjs';
import { activeResident, requireActiveResident } from './residents.mjs';
import { detect, instructionClasses } from './rules.mjs';
import { ADMIN, SYSTEM, readOptions } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';

const MAX_PER_TASK = 3;
const MAX_AUTOMATIC = 200;
const MAX_AUTOMATIC_IMPORTANCE = 5;
const MOST_AT_ONCE = 200;
// The note on a lesson that nobody had to look at.
export const AUTOMATIC = '自動通過';

// Writes lessons of one resident into one new version of the memory. texts: the words that go in, one for each lesson.
// Resolves to what changes in the row of each.
async function writeDown(tx, { lessons, texts = lessons.map(({ text }) => text), resident, note, actor, inLife = false }) {
  await allowLearning(tx.store, resident.id);
  const { items } = await memoryFor(tx.store, resident.id);
  const added = lessons.map(({ id, kind, importance, source }, index) => ({ id, text: texts[index], kind, importance, source, added: tx.at }));
  const version = await changeMemory(tx, resident, { reason: 'lesson', items: [...items, ...added], note }, { inLife });
  return lessons.map((lesson, index) => {
    tx.event(AEON_LOG, { kind: 'lesson_approved', actor, data: { lesson_id: lesson.id, resident_id: resident.id, memory_version: version.id, edited: texts[index] !== lesson.text } });
    const approval = { status: 'approved', final_text: texts[index], version_id: version.id, note, reviewed_at: tx.at };
    if (lesson.source.ops) appendLedger(tx, { ...lesson, ...approval });
    return approval;
  });
}

async function canApprove(store, resident, lesson, life) {
  if (!resident.auto_approve || lesson.flags.length || lengthOf(lesson.text) > MAX_AUTOMATIC) return false;
  if (life && !['offline', 'library_curated'].includes(life.verification)) return false;
  const { memory_limit: limit } = await readOptions(store);
  const { items } = await memoryFor(store, resident.id, resident.head_version);
  return items.length < limit;
}

// Shared by the agent API and the script player. A flagged lesson always waits for a person,
// even for a resident whose lessons are approved automatically; so does a long one.
export async function proposeLesson(tx, { task, input, who }) {
  if (!task.resident_id) throw new AeonError('no_resident');
  await allowLearning(tx.store, task.resident_id);
  const resident = await requireActiveResident(tx, task.resident_id);
  const text = readText(input, 'text', { max: 500 });
  if (!task.life) {
    const earlier = await tx.store.list('lessons', { where: { resident_id: resident.id } });
    const sameTask = earlier.filter((row) => row.source.task_id === task.id);
    // Sent again after a lost answer: one lesson, not two.
    const same = sameTask.find((row) => row.text === text);
    if (same) return { ...same, replayed: true };
    if (input.reflection && task.review !== 'reflect') throw new AeonError('reflection_closed');
    if (sameTask.length >= MAX_PER_TASK) throw new AeonError('too_many_lessons');
    tx.require('lessons', { resident_id: resident.id }, earlier.length);
  }

  const flags = detect(text, { lesson: true });
  const lesson = {
    id: newId(tx.ctx, 'les'), resident_id: resident.id, text,
    kind: readOption(input, 'kind', MEMORY_KINDS, 'lesson'),
    importance: readInteger(input, 'importance', { min: 1, max: 10, fallback: 5 }),
    source: { world_id: task.world_id, round: task.round, task_id: task.id, via: who.via, client: who.client, model: who.model, ...task.life },
    proposed_by: who.key_id ?? who.via, status: 'pending', flags, created_at: tx.at,
  };
  const automatic = await canApprove(tx.store, resident, lesson, task.life);
  if (automatic) {
    tx.require('residents', { id: resident.id, auto_approve: true });
    lesson.importance = Math.min(lesson.importance, MAX_AUTOMATIC_IMPORTANCE);
  }
  const proof = task.life ? { proposal_hash: await proposalHash(lesson) } : {};
  tx.event(AEON_LOG, { kind: 'lesson_proposed', actor: who.actor, data: { lesson_id: lesson.id, resident_id: resident.id, task_id: task.id, via: who.via, flags, ...proof } });
  for (const rule of flags) {
    await raiseAlert(tx, { rule, world_id: task.world_id, task_id: task.id, key_id: who.key_id, summary: `${resident.name}提出的心得需要留意，請人工審核。`, detail: { lesson_id: lesson.id, text, signs: instructionClasses(text, { lesson: true }) } });
  }
  const [outcome] = automatic ? await writeDown(tx, { lessons: [lesson], resident, note: AUTOMATIC, actor: SYSTEM, inLife: Boolean(task.life) }) : [{}];
  const saved = { ...lesson, ...outcome };
  tx.insert('lessons', saved);
  return saved;
}

const RESULTS = { approve: 'approved', reject: 'rejected' };

const readDecision = (input) => ({ decision: readOption(input, 'decision', Object.keys(RESULTS)), note: readText(input, 'note', { max: 500, fallback: '' }) });

function decline(tx, { id, status, resident_id: resident }, note) {
  tx.update('lessons', { id, status }, { status: 'rejected', note, reviewed_at: tx.at });
  tx.event(AEON_LOG, { kind: 'lesson_rejected', actor: ADMIN, data: { lesson_id: id, resident_id: resident, note } });
}

// The very same answer once more, from a second click or another tab, is no mistake and changes nothing.
const saysTheSame = (lesson, { decision, text, note }) => lesson.status === RESULTS[decision]
  && [[text, lesson.final_text], [note, lesson.note]].every(([sent, kept]) => !sent || sent === kept);

// `seen` is how the lesson looked to the admin: still waiting, or declined earlier and wanted after all.
export async function reviewLesson(ctx, id, input) {
  onlyFields(input, ['decision', 'text', 'note', 'seen']);
  const { decision, note } = readDecision(input);
  const text = readText(input, 'text', { max: 500, fallback: '' });
  const seen = readOption(input, 'seen', ['pending', 'rejected'], 'pending');
  await transact(ctx, async (tx) => {
    const lesson = mustFind(await tx.store.get('lessons', { id }), 'lesson');
    if (saysTheSame(lesson, { decision, text, note })) return;
    if (lesson.status !== seen) throw new AeonError('lesson_reviewed', lesson);
    if (decision === 'reject') {
      decline(tx, lesson, note);
      return;
    }
    const resident = activeResident(await tx.store.get('residents', { id: lesson.resident_id }));
    const [change] = await writeDown(tx, { lessons: [lesson], texts: [text || lesson.text], resident, note, actor: ADMIN });
    tx.update('lessons', { id, status: seen }, change);
  });
  return { lesson: await ctx.store.get('lessons', { id }) };
}

const leave = (lessons, { zh }) => lessons.map(({ id }) => ({ id, reason: zh }));

// As many of these lessons of one resident as there is room for. Resolves to the ones left waiting, with the reason.
async function approveAll(tx, resident, { lessons, note }) {
  const [suspicious, plain] = [lessons.filter(({ flags }) => flags.length), lessons.filter(({ flags }) => !flags.length)];
  const { memory_limit: limit } = await readOptions(tx.store);
  const { items } = await memoryFor(tx.store, resident.id);
  const fitting = plain.slice(0, Math.max(0, limit - items.length));
  const left = [...leave(suspicious, new AeonError('lesson_alone')), ...leave(plain.slice(fitting.length), new AeonError('memory_full', { limit }))];
  if (!fitting.length) return left;
  try {
    const changes = await writeDown(tx, { lessons: fitting, resident: activeResident(resident), note, actor: ADMIN });
    fitting.forEach(({ id }, index) => tx.update('lessons', { id, status: 'pending' }, changes[index]));
    return left;
  } catch (error) {
    if (!(error instanceof AeonError)) throw error;
    return [...left, ...leave(fitting, error)];
  }
}

// One answer for many. What somebody decided in the meantime stays decided, and `before` counts those.
export function reviewLessons(ctx, input) {
  onlyFields(input, ['ids', 'decision', 'note']);
  const { decision, note } = readDecision(input);
  const ids = [...new Set(readList(input, 'ids', { min: 1, max: MOST_AT_ONCE }))];
  return transact(ctx, async (tx) => {
    const found = await rowsById(tx.store, 'lessons', ids);
    const waiting = ids.map((id) => mustFind(found.get(id), 'lesson')).filter(({ status }) => status === 'pending');
    const left = [];
    if (decision === 'reject') waiting.forEach((lesson) => decline(tx, lesson, note));
    else {
      const residents = await rowsById(tx.store, 'residents', waiting.map(({ resident_id: id }) => id));
      for (const [id, lessons] of Map.groupBy(waiting, (lesson) => lesson.resident_id)) left.push(...await approveAll(tx, residents.get(id), { lessons, note }));
    }
    return { done: waiting.length - left.length, left, before: ids.length - waiting.length };
  });
}
