// A research space owns its residents. Only this operation reads another AEON, and it never writes there.
import { sameValue } from './canonical.mjs';
import { POLICY } from './district.mjs';
import { AeonError } from './errors.mjs';
import { interestCounts } from './growth.mjs';
import { ORIGINALS, isPerson, profileVersion } from './identity.mjs';
import { onlyFields, readInteger, readList, readOption } from './input.mjs';
import { createLife, invalidLife, saveLife } from './life-state.mjs';
import { newId } from './random.mjs';
import { activeResident, insertPerson, preferencesFrom } from './residents.mjs';
import { ADMIN } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';

const MAX = 144;
const isSpaceCopy = (id) => id.startsWith('res_copy_');
const kindOf = (id) => isSpaceCopy(id) ? 'copy' : id.startsWith('res_blank_') ? 'blank' : 'controlled';

export async function spaceKinds({ store }) {
  const rows = await store.list('residents', { where: { id: ORIGINALS }, columns: ['id'] });
  return { kinds: Object.fromEntries(rows.map(({ id }) => [id, kindOf(id)])) };
}

function selected(body) {
  onlyFields(body, ['kind', 'ids']);
  const ids = readList(body, 'ids', { min: 1, max: MAX });
  if (new Set(ids).size !== ids.length || !ids.every((id) => typeof id === 'string' && isPerson(id) && id.startsWith('res_'))) {
    invalidLife('ids', '請選擇不同的日常居民。', 'choose distinct daily residents');
  }
  return ids;
}

function stateFrom(life) {
  const interests = interestCounts(life).map((entry) => ({ ...entry, sources: [], step: 0 }));
  const preferences = (life?.preferences ?? []).map(({ context, support, counter, score }) => ({ context, support, counter, score }));
  if (!preferences.length && !interests.length) return null;
  return {
    preferences, next_options: [], open_question: '', web_question: '',
    last: interests.length ? { growth: { interests, goal: null, history: [], recent: [], contacts: [] } } : null,
  };
}

// Copy only memory that the admin supplied at creation and has left unmodified in the current version.
// Approval to enter a daily resident's private memory does not grant permission to share it.
function birthMemories(first, latest) {
  const current = new Map(latest.items.map((item) => [item.id, item]));
  return first.items.filter((item) => item.source?.via === 'admin' && sameValue(item, current.get(item.id)));
}

function birthProfile({ name, color }, origin) {
  const { persona = '', core = {} } = origin?.known_birth ? origin.profile : {};
  return { name, color, persona, core };
}

async function sample(store, ids) {
  const where = { resident_id: { in: ids } };
  const [people, origins, lives, memories, first] = await store.readAll([
    { table: 'residents', where: { id: { in: ids } } },
    { table: 'origins', where, columns: ['resident_id', 'profile', 'known_birth'] },
    { table: 'lives', where, columns: ['resident_id', 'last', 'preferences'] },
    { table: 'memory_versions', where, per: 'resident_id', order: '-seq', limit: 1, columns: ['resident_id', 'id', 'items'] },
    { table: 'memory_versions', where: { ...where, seq: 1 }, columns: ['resident_id', 'id', 'items'] },
  ]);
  const byOwner = (rows) => new Map(rows.map((row) => [row.resident_id, row]));
  const profiles = new Map(people.map((row) => [row.id, row]));
  const births = byOwner(origins);
  const states = byOwner(lives);
  const versions = byOwner(memories);
  const seedMemories = byOwner(first);
  const imported = preferencesFrom(first);
  return ids.map((id) => {
    const person = activeResident(profiles.get(id));
    const version = versions.get(id);
    const seed = seedMemories.get(id);
    if (!seed || version?.id !== person.head_version) throw new AeonError('snapshot_changed');
    return { id, profile: birthProfile(person, births.get(id)), memory: seed.id, preferences: imported.get(id),
      items: birthMemories(seed, version), initial: stateFrom(states.get(id)) };
  });
}

function beginCopy(tx, id, initial) {
  const life = createLife(tx, id);
  saveLife(tx, life, { ...initial, continuous: 0 });
  const { run_id, enabled, social, web_sources, granted, remaining, wake_at } = life;
  tx.event(AEON_LOG, { kind: 'life_configured', actor: ADMIN, data: {
    resident_id: id, run_id, enabled, social, web_sources, granted, remaining, wake_at, grant: 0, initial,
  } });
}

async function addCopy(tx, index, { id, profile, memory, items, preferences, initial }) {
  const space = { kind: 'copy', source_id: id, source_memory: memory, source_profile: await profileVersion(profile) };
  const brought = items.map(({ id, text, kind, importance }) => ({
    id: newId(tx.ctx, 'mem'), text, kind, importance, added: tx.at, source: { via: 'sample', preference: preferences.has(id) },
  }));
  const resident = await insertPerson(tx, profile, index, { items: brought, space });
  if (initial) beginCopy(tx, resident.id, initial);
  return resident;
}

function blanks(body) {
  onlyFields(body, ['kind', 'count']);
  return Array(readInteger(body, 'count', { min: 1, max: MAX })).fill(null);
}

export async function populateSpace(ctx, daily, body) {
  if (ctx.store === daily.store) invalidLife('kind', '請選擇研究紀元。', 'choose a research space');
  const kind = readOption(body, 'kind', ['blank', 'copy']);
  const rows = kind === 'blank' ? blanks(body) : await sample(daily.store, selected(body));
  return transact(ctx, async (tx) => {
    const offset = await tx.store.count('residents', { id: ORIGINALS });
    if (kind === 'blank') tx.require('residents', { id: ORIGINALS }, offset);
    const members = [];
    for (const [position, row] of rows.entries()) {
      const index = offset + position;
      const { id, name } = row ? await addCopy(tx, index, row)
        : await insertPerson(tx, { name: '空白 ' + (index + 1) }, index, { space: { kind } });
      members.push({ id, name });
    }
    return { added: members.length, members };
  });
}

// Ordinary tasks and worlds use the local, evolving state. Only the resident sees it.
export async function spaceContexts(store, ids) {
  const copies = ids.filter(isSpaceCopy);
  if (!copies.length) return new Map();
  const rows = await store.list('lives', { where: { resident_id: { in: copies } },
    columns: ['resident_id', 'preferences', 'open_question', 'web_question', 'next_options', 'last'] });
  return new Map(rows.map(({ resident_id, last, ...state }) => {
    const { interests = [], goal = null } = last?.growth ?? {};
    return [resident_id, { life: { ...state, rule: POLICY, interests: interests.map(({ name }) => name), goal: goal?.text ?? null } }];
  }));
}
