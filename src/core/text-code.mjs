// The short name of one text for a chat AI, for example k3f9-2-5-q7bd-03fe: the end of the task's id, the step, the number
// of the version of the memory it holds and the end of its id, and how the version of the character begins. The answer
// repeats it in `for`. So AEON knows what an answer was written from, whatever changed since the text was copied and
// whatever page the answer comes back on. After a backup is put back the numbers count from there again: another memory
// can get the same number, but never the same id.
import { AeonError } from './errors.mjs';
import { profileChanges, profileVersion } from './identity.mjs';
import { basisNow } from './packet.mjs';
import { AEON_LOG } from './tx.mjs';

const LETTERS = 4;
const CODE = /^([a-z2-7]{4})(?:-(\d{1,4}))?(?:-(\d{1,9})-([a-z2-7]{4})-([0-9a-f]{4}))?$/;
const endOf = (id) => id.slice(-LETTERS);

// `packet` and `basis` are those the text was made from. A task that belongs to nobody has no memory and no character.
export const textCode = ({ id }, { you, next_step: step }, { memory_version: memory, profile_version: profile }) =>
  [endOf(id), step, ...(you ? [you.memory.number, endOf(memory), profile.slice(0, LETTERS)] : [])].filter(Boolean).join('-');

// An AI may use other dashes or put a space in. What does not look like a code at all names no text.
export function readCode(named) {
  const plain = typeof named === 'string' ? named.normalize('NFKC').toLowerCase().replace(/\p{Pd}/gu, '-').replace(/\s/g, '') : '';
  const found = CODE.exec(plain);
  if (!found) return null;
  const [, task, step, number, memory, profile] = found;
  return { task, step: step ? Number(step) : null, number: number ? Number(number) : null, memory: memory ?? null, profile: profile ?? null };
}

export const isFor = ({ id }, code) => endOf(id) === code.task;

// The version of the character that begins like this: nearly always the one of now, else an earlier one on the record.
async function characterNamed(store, person, start) {
  const now = await profileVersion(person);
  if (now.startsWith(start)) return now;
  return (await profileChanges(store, person)).map(({ data }) => data.before_version).find((version) => version.startsWith(start));
}

// The step and the two versions the text with this code was made from.
export async function madeFromCode(store, task, { step, number, memory, profile }) {
  if (!task.resident_id) return { step, basis: {} };
  const person = await store.get('residents', { id: task.resident_id });
  const version = memory && await store.get('memory_versions', { resident_id: task.resident_id, seq: number });
  const known = profile && await characterNamed(store, person, profile);
  if (!known || !version || endOf(version.id) !== memory) throw new AeonError('copy_again');
  return { step, basis: { memory_version: version.id, profile_version: known } };
}

// What happens to a resident that also changes the text of a task.
const CHANGES = ['lesson_approved', 'memory_edit', 'memory_restore', 'memory_reset', 'resident_changed'];

// The log keeps the order of things, also when two of them happen in one moment. A round is opened in the log of its own
// world, so there only the time tells.
async function changesSince(store, task) {
  const opened = task.kind === 'assignment' ? await store.list('events', { where: { world_id: AEON_LOG, kind: 'assignment_created', at: task.created_at }, columns: ['seq', 'data'] }) : [];
  const { seq } = opened.find(({ data }) => data.task_id === task.id) ?? {};
  const later = seq ? { seq: { gt: seq } } : { at: { gt: task.created_at } };
  const changes = await store.list('events', { where: { world_id: AEON_LOG, about: task.resident_id, kind: { in: CHANGES }, ...later }, order: 'seq', columns: ['data'] });
  return changes.map(({ data }) => data);
}

// What could have been copied. A profile can change and then change back before an answer comes in.
export async function textHistory(store, task) {
  const now = await basisNow(store, task);
  if (!task.resident_id) return { now, opened: now, changed: false };
  const changes = await changesSince(store, task);
  const profile = changes.find((data) => data.before_version)?.before_version;
  const next = changes.find((data) => data.memory_version)?.memory_version;
  const opened = { ...now, profile_version: profile ?? now.profile_version };
  // A world may have pinned an earlier memory, unaffected by subsequent edits.
  if (next && now.memory_version === (await store.get('residents', { id: task.resident_id })).head_version) {
    opened.memory_version = (await store.get('memory_versions', { id: next })).parent_id;
  }
  return { now, opened, changed: Boolean(profile) || opened.memory_version !== now.memory_version };
}
