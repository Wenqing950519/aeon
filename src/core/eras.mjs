// Only the original population has an address on the life and task queues.
// Named templates and blank positions are separate, inert source records.
import { hashOf } from './canonical.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { ORIGINALS } from './identity.mjs';
import { onlyFields, readInteger, readList, readObject, readOneOf, readOption, readText } from './input.mjs';
import { newId } from './random.mjs';
import { appendResidents, retireBatch } from './residents.mjs';
import { ADMIN } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';

const living = { id: 'living', name: '紀元一', kind: 'living', version: 1 };
export const mainListName = (ctx) => ctx.research ? '本紀元居民' : living.name;
const reject = (zh) => { throw new AeonError('invalid_input', { field: 'era', zh, en: 'invalid or stale era selection' }); };
const tableOf = (kind) => kind === 'profiles' ? 'cast_profiles' : 'blank_seats';
const event = (tx, kind, data) => tx.event(AEON_LOG, { kind: 'era_' + kind, actor: ADMIN, data });
export const sourceKind = (id) => {
  if (id.startsWith('cast_')) return 'profiles';
  return id.startsWith('slot_') ? 'blank' : 'living';
};

async function nameFor(tx, input) {
  const name = readText(input, 'name', { max: 40 }).normalize('NFKC');
  if (name === living.name || name === mainListName(tx.ctx) || await tx.store.get('eras', { name })) reject('紀元名稱已使用。');
  return name;
}

const describe = (row) => ({ ...row, name: row.name ?? `空白 ${row.ordinal}` });

const LISTED = ['id', 'era_id', 'ordinal', 'batch'];

// Everybody who lives here, with the batch they came in.
async function residentsWithBatch(store, columns) {
  const [people, created] = await store.readAll([
    { table: 'residents', where: { id: ORIGINALS, status: 'active' }, columns },
    { table: 'events', where: { world_id: AEON_LOG, kind: 'resident_created' }, columns: ['data'] },
  ]);
  const batches = new Map(created.map(({ data }) => [data.resident_id, data.batch]));
  return people.map((person) => ({ ...person, era_id: living.id, batch: batches.get(person.id) ?? '個別新增' }));
}

// Every era with how many there are in it. include: also a short row for each of them, enough to pick them.
export async function listEras(ctx, include = false) {
  const { store } = ctx;
  const main = { ...living, name: mainListName(ctx) };
  const eras = await store.list('eras');
  if (!include) {
    const [residents, ...amounts] = await Promise.all([
      store.count('residents', { id: ORIGINALS, status: 'active' }), ...['cast_profiles', 'blank_seats'].map((table) => store.countBy(table, 'era_id')),
    ]);
    const countOf = ({ id }) => amounts.reduce((sum, amount) => sum + (amount.get(id) ?? 0), 0);
    return { eras: [{ ...main, count: residents }, ...eras.map((era) => ({ ...era, count: countOf(era) }))] };
  }
  const [residents, profiles, blanks] = await Promise.all([
    residentsWithBatch(store, ['id', 'name', 'color']), store.list('cast_profiles', { columns: [...LISTED, 'name'] }), store.list('blank_seats', { columns: LISTED }),
  ]);
  const groups = Map.groupBy([...residents, ...profiles, ...blanks], (row) => row.era_id);
  return { eras: [main, ...eras].map((era) => {
    const members = (groups.get(era.id) ?? []).map(describe);
    return { ...era, count: members.length, members };
  }) };
}

// One era with everything about everybody in it.
export async function eraDetail(ctx, id) {
  const { store } = ctx;
  const era = id === living.id ? { ...living, name: mainListName(ctx) } : mustFind(await store.get('eras', { id }), 'era');
  const members = id === living.id ? await residentsWithBatch(store, ['id', 'name', 'persona', 'core']) : (await store.list(tableOf(era.kind), { where: { era_id: id } })).map(describe);
  return { era: { ...era, count: members.length, members } };
}

export async function createEra(ctx, input) {
  onlyFields(input, ['name', 'kind', 'initial']);
  return transact(ctx, async (tx) => {
    const era = { id: newId(ctx, 'era'), name: await nameFor(tx, input), kind: readOption(input, 'kind', ['profiles', 'blank']),
      version: 1, serial: 0, created_at: tx.at };
    tx.insert('eras', era);
    event(tx, 'created', era);
    if (!input.initial) return { era: { ...era, count: 0 } };
    const { added } = await loadBatch(tx, era, readObject(input, 'initial'));
    const patch = { serial: added, version: 2 };
    tx.update('eras', { id: era.id }, patch);
    return { era: { ...era, ...patch, count: added } };
  });
}

export function readProfile(item) {
  const data = readObject({ item }, 'item');
  onlyFields(data, ['name', 'persona', 'core']);
  const core = readObject(data, 'core', {});
  const keys = ['role', 'values', 'boundaries'];
  onlyFields(core, keys);
  return {
    name: readText(data, 'name', { max: 40 }), persona: readText(data, 'persona', { max: 2000, fallback: '' }),
    core: Object.fromEntries(keys.map((k) => [k, readText(core, k, { max: 500, fallback: '' })])),
  };
}

async function imported(era, input) {
  if (era.kind === 'blank') {
    onlyFields(input, ['version', 'count', 'batch']);
    return Array.from({ length: readInteger(input, 'count', { min: 1, max: 200 }) }, () => ({}));
  }
  onlyFields(input, ['version', 'profiles', 'batch']);
  return Promise.all(readList(input, 'profiles', { min: 1, max: 200 }).map((raw, index) => readOneOf(index, raw, () => readProfile(raw))));
}

async function loadBatch(tx, era, input) {
  const batch = readText(input, 'batch', { max: 60, fallback: `第 ${era.version} 批` });
  const prefix = era.kind === 'blank' ? 'slot' : 'cast';
  const rows = (await imported(era, input)).map((profile, i) => ({
    id: newId(tx.ctx, prefix), era_id: era.id, ordinal: era.serial + i + 1, batch, ...profile,
  }));
  for (const row of rows) tx.insert(tableOf(era.kind), row);
  const hashes = await Promise.all(rows.map(async (row) => [row.id, await hashOf(row)]));
  event(tx, 'imported', { id: era.id, hashes, version: era.version + 1 });
  return { members: rows.map(describe), added: rows.length };
}

async function extract(tx, era, input) {
  onlyFields(input, ['version', 'ids']);
  const ids = readList(input, 'ids', { min: 1, max: 200 });
  if (ids.some((id) => typeof id !== 'string')) reject('請選擇本紀元的居民。');
  const table = tableOf(era.kind);
  const where = { era_id: era.id, id: { in: ids } };
  const rows = await tx.store.list(table, { where });
  if (rows.length !== ids.length) reject('部分居民已移除、重複或屬於其他紀元。');
  tx.remove(table, where);
  event(tx, 'extracted', { id: era.id, ids, version: era.version + 1 });
  const profiles = rows.map(({ name, persona, core }) => ({ name, persona, core }));
  return { ...(era.kind === 'blank' ? { count: rows.length } : { profiles }), removed: rows.length };
}

export async function changeEra(ctx, id, op, input) {
  return transact(ctx, async (tx) => {
    if (id === living.id && input.version === 1) {
      if (op === 'import') return appendResidents(tx, input);
      if (op === 'extract') return retireBatch(tx, input);
    }
    const era = await tx.store.get('eras', { id });
    if (!era || id === living.id) reject('紀元一固定保留，其他紀元請重新確認是否存在。');
    if (input.version !== era.version) reject('名單已改變。請重新整理後確認。');
    const table = tableOf(era.kind);
    const where = { era_id: id };
    const count = await tx.store.count(table, where);
    if (op === 'delete') {
      onlyFields(input, ['version', 'name']);
      if (input.name !== era.name) reject('請輸入完整的紀元名稱。');
      tx.require('eras', { id, version: era.version });
      tx.remove(table, where);
      tx.remove('eras', { id });
      event(tx, 'deleted', { id, count });
      return { deleted: id, count };
    }
    const change = await apply(tx, era, op, input);
    const patch = { version: era.version + 1, serial: era.serial + (change.added ?? 0), name: change.name ?? era.name };
    tx.update('eras', { id, version: era.version }, patch);
    return { ...change, era: { ...era, ...patch, count: count + (change.added ?? 0) - (change.removed ?? 0) } };
  });
}

async function apply(tx, era, op, input) {
  if (op === 'import') return loadBatch(tx, era, input);
  if (op === 'extract') return extract(tx, era, input);
  onlyFields(input, ['name', 'version']);
  const name = await nameFor(tx, input);
  event(tx, 'renamed', { id: era.id, name, version: era.version + 1 });
  return { name };
}

function sourceProfile(row, seat) {
  const name = row.name ?? `座位 ${seat}`;
  return {
    ...readProfile({ name, persona: row.persona, core: row.core }), color: '#6366f1', auto_approve: false,
  };
}

// Preserve the requested ordering while checking each source inventory only once.
export async function librarySources(tx, seats) {
  const sources = new Map();
  if (!seats.length) return sources;
  const positions = new Map(seats.map(({ resident_id, seat }) => [resident_id, seat]));
  const rows = [];
  for (const [kind, ids] of Map.groupBy([...positions.keys()], sourceKind)) {
    rows.push(...await tx.store.list(tableOf(kind), { where: { id: { in: ids } } }));
  }
  if (rows.length !== seats.length) reject('裡有居民已經移出，或整份名單已經刪除。請重新選擇。');
  const groups = Map.groupBy(rows, (row) => row.era_id);
  const eras = await tx.store.list('eras', { where: { id: { in: [...groups.keys()] } } });
  if (eras.length !== groups.size) reject('請重新選擇紀元。');
  for (const era of eras) {
    tx.require('eras', { id: era.id, version: era.version });
    const members = groups.get(era.id);
    tx.require(tableOf(era.kind), { era_id: era.id, id: { in: members.map((m) => m.id) } }, members.length);
    for (const row of members) {
      if (sourceKind(row.id) !== era.kind) reject('請重新選擇紀元。');
      sources.set(row.id, { id: era.id, name: era.name, profile: sourceProfile(row, positions.get(row.id)) });
    }
  }
  return sources;
}
