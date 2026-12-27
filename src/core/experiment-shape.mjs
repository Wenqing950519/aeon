// The assignment on file is immutable. Current progress comes from worlds and tasks.
import { AeonError } from './errors.mjs';
import { isObject, onlyFields, readFlag, readInteger, readList, readObject, readOption, readText } from './input.mjs';
import { MAX_SEATS } from '../templates/shape.mjs';

// D1's smallest per-invocation query budget includes one call for the whole
// atomic write. Reserve space for authentication and bookkeeping. The rest pays
// for each roster, source inventories, sample, ledgers, memories and event head.
const REQUEST_QUERIES = 1000;
const OVERHEAD = 40;
const QUERIES_PER_WORLD = 16;
const MAX_WORLDS = Math.floor((REQUEST_QUERIES - OVERHEAD) / QUERIES_PER_WORLD);
const mixedTemplates = ['tool_choice', 'geo_eval', 'freeform', 'harbor'];

function reject(field, zh, en) {
  throw new AeonError('invalid_input', { field, zh, en });
}

function groupOf(entry) {
  const group = readObject({ entry }, 'entry');
  onlyFields(group, ['name', 'residents', 'exposed']);
  const name = readText(group, 'name', { max: 60 });
  const residents = readList(group, 'residents', { min: 1, max: MAX_WORLDS * MAX_SEATS });
  if (!residents.every((id) => typeof id === 'string' && /^(?:res|cast|slot)_\w+$/.test(id))) {
    reject('residents', '請選取居民。', 'choose original resident ids');
  }
  if (residents.length !== new Set(residents).size) reject('residents', '同組不能重複選取居民。', 'duplicate in group');
  return { name, residents, exposed: readFlag(group, 'exposed') };
}

export function assignmentOf(input) {
  const template = readOption(input, 'template', [...mixedTemplates, 'procurement']);
  const design = readOption(input, 'design', ['isolated', 'mixed']);
  const groups = readList(input, 'groups', { min: 2, max: design === 'mixed' ? MAX_SEATS : MAX_WORLDS }).map(groupOf);
  const residents = groups.flatMap((group) => group.residents);
  if (groups.length !== new Set(groups.map((g) => g.name)).size) reject('groups', '每一組的名字都要不同。', 'duplicate group name');
  const stages = groups.reduce((count, group) => count + Math.ceil(group.residents.length / MAX_SEATS), 0);
  if (design === 'isolated' && stages > MAX_WORLDS) {
    reject('groups', `分組後一次最多可建立 ${MAX_WORLDS} 個世界。`, 'too many worlds');
  }
  if (design === 'mixed') {
    if (!mixedTemplates.includes(template)) reject('template', '混居請選能夠互相交流的世界。', 'mixed experiments need communication');
    if (residents.length > MAX_SEATS) reject('groups', '混居的居民要能在同一個世界相遇。', 'mixed groups must fit in one world');
    if (new Set(residents).size !== residents.length) reject('groups', '混居時每位居民只能出現一次。', 'overlapping mixed groups');
    readInteger(input, 'max_rounds', { min: 2, max: 1000, fallback: 10 });
  }
  const corpus_id = readText(input, 'corpus_id', { max: 40, fallback: null });
  if (Boolean(corpus_id) !== groups.some((g) => g.exposed)) {
    reject('corpus_id', '請同時指定固定教材與可閱讀的組別。', 'specify both frozen reading and the groups receiving it');
  }
  return { name: readText(input, 'name', { max: 48 }), template, design, groups, corpus_id };
}

function matchesPlan(value) {
  const plan = assignmentOf(value);
  const { corpus_hash, max_rounds, seed, purpose } = value;
  readInteger({ max_rounds }, 'max_rounds', { min: 1, max: 1000 });
  readInteger({ seed }, 'seed', { min: 1, max: 2 ** 31 });
  readText({ purpose }, 'purpose', { max: 1000, fallback: '' });
  if (typeof purpose !== 'string' || plan.name !== value.name || plan.corpus_id !== value.corpus_id) return false;
  if (plan.corpus_id ? typeof corpus_hash !== 'string' || !/^[a-f0-9]{64}$/.test(corpus_hash) : corpus_hash !== null) return false;
  if (plan.template === 'procurement' && max_rounds !== 1) return false;
  return plan.groups.every((g, i) => g.name === value.groups[i].name && g.exposed === value.groups[i].exposed);
}

function matchesWorlds({ worlds, groups, design }) {
  const remaining = new Map(groups.map((group) => [group.name, group.residents.length]));
  if (design === 'mixed') {
    remaining.clear();
    remaining.set(null, groups.reduce((n, g) => n + g.residents.length, 0));
  }
  const ids = new Set();
  for (const world of readList({ worlds }, 'worlds', { min: 1, max: MAX_WORLDS })) {
    onlyFields(world, ['world_id', 'group', 'name', 'participants']);
    const { world_id, group, participants } = world;
    if (typeof world_id !== 'string' || !/^lab_[a-z2-7]{10}$/.test(world_id) || ids.has(world_id) || !remaining.has(group)) return false;
    ids.add(world_id);
    readText(world, 'name', { max: 60 });
    readInteger(world, 'participants', { min: 1, max: MAX_SEATS });
    const count = remaining.get(group) - participants;
    if (count > 0 && design === 'isolated') remaining.set(group, count);
    else if (count === 0) remaining.delete(group);
    else return false;
  }
  return remaining.size === 0;
}

export function verifyExperiment(row) {
  try {
    if (!isObject(row) || typeof row.id !== 'string' || !/^exp_[a-z2-7]{10}$/.test(row.id) || new Date(row.created_at).toISOString() !== row.created_at) return false;
    onlyFields(row.value, ['name', 'template', 'design', 'groups', 'seed', 'corpus_id', 'corpus_hash', 'purpose', 'max_rounds', 'worlds']);
    return matchesPlan(row.value) && matchesWorlds(row.value);
  } catch {
    return false;
  }
}
