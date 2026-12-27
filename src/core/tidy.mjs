// A tidied memory that came back with a task. It waits until the admin uses it or turns it down, however long that
// takes, and using it never costs what was learnt or changed after the AI was given the old list.
import { asRead } from './engine.mjs';
import { AeonError } from './errors.mjs';
import { onlyFields, readList, readOption, readText } from './input.mjs';
import { rowsById } from './lookup.mjs';
import { changeMemory, memoryFor, readVersion } from './memory.mjs';
import { requireActiveResident } from './residents.mjs';
import { ADMIN, readOptions } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';

const listOf = (task) => (task.kind === 'assignment' && task.status === 'done' && task.resident_id && task.result.report.memory_items) || [];

// The rule of FILL in schema.mjs, for a backup from before the decision was written down.
export function withReviews({ residents, memory_versions: versions, tasks }) {
  const heads = new Set(residents.map(({ head_version: head }) => head));
  const numbers = new Map(versions.filter(({ id }) => heads.has(id)).map((version) => [version.resident_id, version.seq]));
  const isWaiting = (task) => listOf(task).length > 0 && task.result.packet?.you?.memory.number === numbers.get(task.resident_id);
  return tasks.map((task) => ('review' in task ? task : { ...task, review: isWaiting(task) ? 'pending' : null }));
}

const wordsOf = ({ text, kind, importance }) => ({ text, kind, importance });
const readsTheSame = (left, right) => ['text', 'kind', 'importance'].every((field) => left[field] === right[field]);

// The number of the memory a list was made from. Tasks from before both were kept together only know the number.
const numberIn = (task) => task.result.packet?.you?.memory.number;

async function memoryGiven(store, task, head) {
  const number = numberIn(task);
  return (task.memory_version && await readVersion(store, task.resident_id, { id: task.memory_version }))
    || (number && await readVersion(store, task.resident_id, { seq: number })) || head;
}

function takeWith(pool, text) {
  const found = [...pool.values()].find((item) => item.text === text);
  if (found) pool.delete(found.id);
  return found;
}

// Which item of the memory each line of the list is about. now: as it reads today. old: as the AI was given it, for a
// line that brings back what was reworded or taken out since; `now` is then what became of it, if anything is left.
function pairUp(list, given, today) {
  const [before, left] = [given, today].map((items) => new Map(items.map((item) => [item.id, item])));
  const pairs = list.map((line) => ({ line, now: takeWith(left, line.text) }));
  for (const { now } of pairs) if (now && before.get(now.id)?.text === now.text) before.delete(now.id);
  for (const pair of pairs.filter(({ now }) => !now)) {
    pair.old = takeWith(before, pair.line.text);
    pair.now = left.get(pair.old?.id);
    left.delete(pair.old?.id);
  }
  return { pairs, left: [...left.values()], unmatched: [...before.values()] };
}

// What using the list would leave the resident with, and what the admin should see before deciding. Whatever was done to
// an item after the AI had been given it counts, unless the admin says that the list does. fromList: the lines, from 1,
// for which it does. What the AI had read and left out goes, except for what the admin wants to keep: the ids in `keep`.
async function planOf(store, task, { fromList = [], keep = [] } = {}) {
  const head = await memoryFor(store, task.resident_id);
  const given = (await memoryGiven(store, task, head)).items;
  const { pairs, left, unmatched } = pairUp(listOf(task), given, head.items);
  const isUntouched = (item) => given.some((old) => old.id === item.id && readsTheSame(old, item));
  const source = { via: task.done_via ?? 'admin', task_id: task.id, client: task.done_client, model: task.done_model };
  const conflicts = [];
  const tidied = pairs.flatMap(({ line, now, old }, index) => {
    const words = wordsOf(line);
    if (!now && !old) return [{ id: line.id, ...words, source, added: line.added }];
    if (now && (isUntouched(now) || readsTheSame(now, words))) return [{ ...now, ...words }];
    conflicts.push({ line: index + 1, now: now ? wordsOf(now) : null, tidied: words });
    return fromList.includes(index + 1) ? [{ ...(now ?? old), ...words }] : [now].filter(Boolean);
  });
  const leaving = left.filter(isUntouched);
  const later = left.filter((item) => !isUntouched(item));
  const items = [...tidied, ...leaving.filter(({ id }) => keep.includes(id)), ...later];
  const remembered = new Set(head.items.map(({ id }) => id));
  return {
    head, items, leaving, later, conflicts, gone: unmatched.filter(({ id }) => !remembered.has(id)),
    inUse: !conflicts.length && items.length === head.items.length && items.every((item, index) => readsTheSame(item, head.items[index])),
  };
}

// For the page of the task. Null when it brought no list.
export async function describeTidy(store, task) {
  if (!listOf(task).length) return null;
  if (task.review === 'used') return { state: 'used' };
  const { head, items, leaving, later, gone, conflicts, inUse } = await planOf(store, task);
  const { memory_limit: limit } = await readOptions(store);
  // Without a state it is a list from before the decision was written down.
  const fits = items.length <= Math.max(limit, head.items.length);
  return { state: task.review ?? 'unknown', base: head.id, leaving, later, gone, conflicts, in_use: inUse, total: items.length, limit, fits };
}

// Other lists for the same resident may still wait. One made from a newer memory than this list goes on waiting: it is
// compared with whatever the resident remembers then. The others are out of date.
async function passOver(tx, used) {
  const others = await tx.store.list('tasks', { where: { resident_id: used.resident_id, review: 'pending', id: { ne: used.id } } });
  const versions = await rowsById(tx.store, 'memory_versions', [used, ...others].map(({ memory_version: version }) => version), ['id', 'seq']);
  const madeFrom = (task) => versions.get(task.memory_version)?.seq ?? numberIn(task) ?? 0;
  for (const other of others) if (madeFrom(other) <= madeFrom(used)) tx.update('tasks', { id: other.id, review: 'pending' }, { review: 'replaced' });
}

// Older dashboards send the version as base. Both names must describe the same preview.
function reviewedVersion({ base, expected_head_version: expected = base }, decision) {
  if (base !== undefined && base !== expected) throw new AeonError('memory_changed');
  return readText({ base: expected }, 'base', { max: 40, fallback: decision === 'drop' ? null : undefined });
}

// The admin decides on the version shown in the preview. `from_list` names the lines of the list
// that count even though the memory was changed there meanwhile, and `keep` what stays although the list leaves it out.
export async function reviewTidy(ctx, id, input) {
  onlyFields(input, ['decision', 'expected_head_version', 'base', 'from_list', 'keep']);
  const decision = readOption(input, 'decision', ['use', 'drop']);
  const base = reviewedVersion(input, decision);
  const fromList = readList(input, 'from_list', { max: 1000, fallback: [] });
  const keep = readList(input, 'keep', { max: 1000, fallback: [] });
  await transact(ctx, async (tx) => {
    const task = await tx.task(id);
    if (!listOf(task).length) throw new AeonError('nothing_to_review');
    if (task.review === 'used') throw new AeonError('memory_used');
    const resident = await requireActiveResident(tx, task.resident_id);
    if (base && base !== resident.head_version) throw new AeonError('memory_changed');
    const decided = (review) => tx.update('tasks', { ...asRead(task), review: task.review }, { review });
    if (decision === 'drop') {
      decided('dropped');
      tx.event(AEON_LOG, { kind: 'memory_declined', actor: ADMIN, data: { task_id: id, title: task.title, resident_id: resident.id } });
      return;
    }
    const { items, conflicts, leaving } = await planOf(tx.store, task, { fromList, keep });
    const isAskedAbout = fromList.every((line) => conflicts.some((conflict) => conflict.line === line)) && keep.every((item) => leaving.some((other) => other.id === item));
    if (!isAskedAbout) throw new AeonError('memory_changed');
    const version = await changeMemory(tx, resident, { reason: 'edit', items, note: `採用「${task.title}」整理好的清單` });
    decided('used');
    await passOver(tx, task);
    tx.event(AEON_LOG, { kind: 'memory_edit', actor: ADMIN, data: { resident_id: resident.id, memory_version: version.id, seq: version.seq, hash: version.hash, task_id: id } });
  });
  return { task_id: id };
}

export async function tidyNotices(store) {
  const waiting = await store.list('tasks', { where: { review: 'pending' }, columns: ['id', 'resident_id'], order: '-rowid' });
  const residents = await rowsById(store, 'residents', waiting.map(({ resident_id: id }) => id), ['id', 'name', 'status']);
  return waiting.map((task) => ({ task, resident: residents.get(task.resident_id) })).filter(({ resident }) => resident.status === 'active').map(({ task, resident: { id, name } }) => ({
    kind: 'memory_tidy', severity: 'warn', target_type: 'task', target_id: task.id, text: `${name}的記憶整理好了，等你看過再更新。`,
    task_id: task.id, resident_id: id, resident_name: name,
  }));
}
