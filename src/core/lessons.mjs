// Lessons: proposed on behalf of a resident, reviewed by the admin, then added to memory.
import { raiseAlert } from './alerts.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { onlyFields, readInteger, readOption, readText } from './input.mjs';
import { MEMORY_KINDS, changeMemory, memoryFor } from './memory.mjs';
import { newId } from './random.mjs';
import { activeResident, requireActiveResident } from './residents.mjs';
import { detect, instructionClasses } from './rules.mjs';
import { ADMIN, SYSTEM, readOptions } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';

const MAX_PER_TASK = 3;
const MAX_AUTOMATIC = 200;

async function approve(tx, { lesson, resident, text, note, actor }) {
  const { items } = await memoryFor(tx.store, resident.id);
  const item = { id: lesson.id, text, kind: lesson.kind, importance: lesson.importance, source: lesson.source, added: tx.at };
  const version = await changeMemory(tx, resident, { reason: 'lesson', items: [...items, item], note });
  tx.event(AEON_LOG, { kind: 'lesson_approved', actor, data: { lesson_id: lesson.id, resident_id: resident.id, memory_version: version.id, edited: text !== lesson.text } });
  return { status: 'approved', final_text: text, version_id: version.id, note, reviewed_at: tx.at };
}

// Shared by the agent API and the script player. A flagged lesson always waits for a person,
// even for a resident whose lessons are approved automatically; so does a long one.
export async function proposeLesson(tx, { task, input, who }) {
  if (!task.resident_id) throw new AeonError('no_resident');
  const resident = await requireActiveResident(tx, task.resident_id);
  const earlier = await tx.store.list('lessons', { where: { resident_id: resident.id } });
  if (earlier.filter((row) => row.source.task_id === task.id).length >= MAX_PER_TASK) throw new AeonError('too_many_lessons');
  tx.require('lessons', { resident_id: resident.id }, earlier.length);

  const text = readText(input, 'text', { max: 500 });
  const flags = detect(text, { lesson: true });
  const lesson = {
    id: newId(tx.ctx, 'les'), resident_id: resident.id, text,
    kind: readOption(input, 'kind', MEMORY_KINDS, 'lesson'),
    importance: readInteger(input, 'importance', { min: 1, max: 10, fallback: 5 }),
    source: { world_id: task.world_id, round: task.round, task_id: task.id, via: who.via, client: who.client, model: who.model },
    proposed_by: who.key_id ?? who.via, status: 'pending', flags, created_at: tx.at,
  };
  tx.event(AEON_LOG, { kind: 'lesson_proposed', actor: who.actor, data: { lesson_id: lesson.id, resident_id: resident.id, task_id: task.id, via: who.via, flags } });
  for (const rule of flags) {
    await raiseAlert(tx, { rule, world_id: task.world_id, task_id: task.id, key_id: who.key_id, summary: `${resident.name}提出的心得需要留意，請人工審核。`, detail: { lesson_id: lesson.id, text, signs: instructionClasses(text, { lesson: true }) } });
  }
  const { memory_limit: limit } = await readOptions(tx.store);
  const { items } = await memoryFor(tx.store, resident.id);
  // A tidied memory list from this task still waits for the admin; adding to the old list now would outdate it.
  const tidying = Boolean(task.result?.report?.memory_items?.length);
  const automatic = resident.auto_approve && !flags.length && !tidying && text.length <= MAX_AUTOMATIC && items.length < limit;
  const outcome = automatic ? await approve(tx, { lesson, resident, text, note: '自動通過', actor: SYSTEM }) : {};
  const saved = { ...lesson, ...outcome };
  tx.insert('lessons', saved);
  return saved;
}

export async function reviewLesson(ctx, id, input) {
  onlyFields(input, ['decision', 'text', 'note']);
  const decision = readOption(input, 'decision', ['approve', 'reject']);
  const note = readText(input, 'note', { max: 500, fallback: '' });
  await transact(ctx, async (tx) => {
    const lesson = mustFind(await tx.store.get('lessons', { id }), 'lesson');
    if (lesson.status !== 'pending') throw new AeonError('lesson_reviewed');
    if (decision === 'approve') {
      const resident = activeResident(await tx.store.get('residents', { id: lesson.resident_id }));
      const text = readText(input, 'text', { max: 500, fallback: lesson.text });
      tx.update('lessons', { id, status: 'pending' }, await approve(tx, { lesson, resident, text, note, actor: ADMIN }));
      return;
    }
    tx.update('lessons', { id, status: 'pending' }, { status: 'rejected', note, reviewed_at: tx.at });
    tx.event(AEON_LOG, { kind: 'lesson_rejected', actor: ADMIN, data: { lesson_id: id, resident_id: lesson.resident_id, note } });
  });
  return { lesson: await ctx.store.get('lessons', { id }) };
}

// The review queue across all residents, newest first.
export async function listLessons(ctx, status) {
  const { store } = ctx;
  const nameById = async (table) => new Map((await store.list(table, { columns: ['id', 'name'] })).map(({ id, name }) => [id, name]));
  const residents = await nameById('residents');
  const worlds = await nameById('worlds');
  const lessons = await store.list('lessons', { where: status ? { status } : {}, order: '-rowid', limit: 500 });
  return {
    lessons: lessons.map((lesson) => ({
      ...lesson, resident_name: residents.get(lesson.resident_id) ?? null, world_name: worlds.get(lesson.source.world_id) ?? null,
    })),
  };
}
