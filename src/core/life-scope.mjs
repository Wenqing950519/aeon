// A key is either open to all enabled residents, names one person, or names a fixed list.
// An individual visit can narrow a key. It cannot turn an empty list into "everyone".
import { AeonError, mustFind } from './errors.mjs';
import { requireOriginal } from './identity.mjs';
import { onlyFields, readList, readText } from './input.mjs';

// Steps a person carries to a chat AI and back. No key is involved, so they are written down under this name, and the
// person may take as long as they like: the place is only lost once somebody else goes on from there.
export const BY_HAND = Object.freeze({ id: 'paste', scope: 'life', resident_id: null, resident_ids: null, step_limit: null, expires_at: '9999-12-31T23:59:59.999Z' });

export function canResume(life, capabilities, { kind, source, tool, origin }, viewer = life.owner) {
  // A new lease cannot dispatch the same search again. A writer can always
  // close an unverified result as unknown, without any online permission.
  if (kind === 'discover') return viewer === origin?.exploration && !['search', 'open'].includes(tool?.action);
  return kind !== 'web' || (capabilities.includes('web') && life.web_sources.includes(source));
}

export async function pendingChoices(store, lives) {
  const ids = lives.filter((life) => life?.pending_id).map((life) => life.resident_id);
  if (!ids.length) return new Map();
  const unfinished = await store.list('life_actions', {
    where: { resident_id: { in: ids }, committed_at: null }, columns: ['resident_id', 'decision'],
  });
  return new Map(unfinished.map((step) => [step.resident_id, step.decision]));
}

const refuse = () => { throw new AeonError('life_scope'); };
export const groupOf = (key) => key.resident_ids == null ? null : JSON.parse(key.resident_ids);

function selection(input) {
  if (input.resident_ids !== undefined) {
    if (input.resident_id !== undefined) refuse();
    const ids = readList(input, 'resident_ids', { min: 1, max: 200 });
    if (new Set(ids).size !== ids.length) refuse();
    for (const id of ids) {
      if (typeof id !== 'string' || !id || id.length > 40 || id.trim() !== id) refuse();
      requireOriginal(id);
    }
    return ids;
  }
  if (input.resident_id === undefined) return null;
  const id = readText(input, 'resident_id', { max: 40 });
  requireOriginal(id);
  return [id];
}

export async function dailyScope(store, scope) {
  onlyFields(scope, ['type', 'resident_id', 'resident_ids']);
  const ids = selection(scope);
  const base = { scope: scope.type, world_id: null, resident_id: null };
  if (!ids) return base;
  const found = await store.count('residents', { id: { in: ids }, status: 'active' });
  mustFind(found === ids.length, 'resident');
  if (scope.resident_ids) return { ...base, resident_ids: JSON.stringify(ids) };
  return { ...base, resident_id: ids[0] };
}

export function keyScope(key) {
  const group = groupOf(key);
  return { type: key.scope, world_id: key.world_id, resident_id: key.resident_id, ...(group && { resident_ids: group }) };
}

export function permitPerson(key, id) {
  const group = groupOf(key);
  if ((key.resident_id && key.resident_id !== id) || (group && !group.includes(id))) refuse();
}

export function lifeWhere(key, input = {}) {
  const requested = selection(input);
  if (requested) for (const id of requested) permitPerson(key, id);
  const ids = requested ?? groupOf(key);
  if (ids) return { resident_id: { in: ids } };
  return key.resident_id ? { resident_id: key.resident_id } : { enabled: true };
}
