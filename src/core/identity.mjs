// Research actors get their own resident and memory chain, never the original's write address.
import { hashOf } from './canonical.mjs';
import { AeonError } from './errors.mjs';
import { clearPrompts, dropPrompt } from './life-hold.mjs';
import { newId } from './random.mjs';
import { AEON_LOG } from './tx.mjs';

export const isCopy = (id) => id?.startsWith('copy_') ?? false;

// The id of a resident starts with "res_" and that of a research copy with "copy_", which sorts before it. So this picks
// the residents themselves without looking at a single copy, and there can be far more of those.
export const ORIGINALS = { gt: 'res_' };
// Letters and digits only: the id stands in the commands that AEON hands out.
export const isPerson = (id) => /^(?:res|copy)_\w+$/.test(id);
export const isStudy = (id) => id?.startsWith('lab_') ?? false;

export function requireOriginal(id) {
  if (isCopy(id)) throw new AeonError('copy_only');
}

export async function allowLearning(store, id) {
  if (!isCopy(id)) return;
  const branch = await store.get('research_copies', { resident_id: id });
  if (!branch?.learning) throw new AeonError('learning_off');
}

export const profileOf = ({ name, persona, core, color, auto_approve }) => ({ name, persona, core, color, auto_approve });

// Residents write in the language their character is written in. Without one it is that of the district.
export function languageOf({ persona, core }) {
  const text = [persona, ...Object.values(core)].join(' ');
  const isChinese = /\p{Script=Han}/u.test(text) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
  return isChinese || !/\p{L}/u.test(text) ? 'Traditional Chinese' : 'the language of the persona';
}
export const profileVersion = (person) => hashOf(profileOf(person));

// Every change of a profile, the newest first. The activity log keeps with each of them what it replaced.
export async function profileChanges(store, person) {
  const changes = await store.list('events', { where: { world_id: AEON_LOG, kind: 'resident_changed' }, order: '-seq', columns: ['at', 'data'] });
  return changes.filter(({ data }) => data.resident_id === person.id);
}

// The resident as they were under an earlier version of their profile, or null when nothing is known of it.
export async function profileAt(store, person, version) {
  if (version === await profileVersion(person)) return person;
  const change = (await profileChanges(store, person)).find(({ data }) => data.before_version === version);
  return change ? { ...person, ...change.data.before } : null;
}

export function rememberOrigin(tx, person, birth = false) {
  const row = { resident_id: person.id, profile: profileOf(person), at: tx.at, known_birth: birth };
  tx.insert('origins', row);
  return hashOf(row);
}

export async function keepOriginal(tx, person) {
  const where = { resident_id: person.id };
  if (!await tx.store.get('origins', where)) return rememberOrigin(tx, person);
}

// Revocation, retirement, profile edits and pause all invalidate even a same-key writer.
// No general time-based counter: a controlled clock may not advance between edits.
export function releaseLife(tx, where) {
  if (where.resident_id) dropPrompt(tx, where.resident_id);
  else if (!Object.keys(where).length) clearPrompts(tx);
  tx.updateAny('lives', where, { owner: null, session: null, lease_until: null, stamp: newId(tx.ctx, 'edit') });
}

export function pinLoaded(tx, person) {
  if (!person) throw new AeonError('not_found', { zh: '居民', en: 'resident' });
  if (person.status !== 'active') throw new AeonError('resident_retired');
  tx.require('residents', { id: person.id, status: 'active', head_version: person.head_version, ...profileOf(person) });
  return person;
}

export async function pinPerson(tx, id) {
  return pinLoaded(tx, await tx.store.get('residents', { id }));
}
