// Run the same commands at preview and confirmation. Only the second transaction can commit.
// Generated ids, creation times and default random seeds never form part of a preview token.
import { hashOf } from './canonical.mjs';
import { mainListName } from './eras.mjs';
import { AeonError } from './errors.mjs';
import { isCopy } from './identity.mjs';
import { onlyFields, readInteger, readList, readObject, readText } from './input.mjs';
import { ADMIN } from './settings.mjs';
import { queueAssignment } from './tasks.mjs';
import { AEON_LOG, previewCommand, transact } from './tx.mjs';
import { draftWorld } from './worlds.mjs';
import { MAX_SEATS } from '../templates/shape.mjs';

const receipt = { world_id: AEON_LOG, kind: 'design_imported' };
const reject = (zh, field = '批次匯入') => {
  throw new AeonError('invalid_input', { field, zh, en: 'check the design and preview it again' });
};

async function atRow(item, label, index, build) {
  try {
    return await build(readObject({ item }, 'item'));
  } catch (error) {
    if (!(error instanceof AeonError)) throw error;
    reject(error.zh, `${label}第 ${index + 1} 筆`);
  }
}

async function directory(store, main) {
  const [people, eras, profiles, blanks] = await Promise.all([
    store.list('residents', { where: { status: 'active' }, columns: ['id', 'name'] }),
    store.list('eras'), ...['cast_profiles', 'blank_seats'].map((table) => store.list(table, { columns: ['id', 'era_id'] })),
  ]);
  const originals = people.filter((p) => !isCopy(p.id));
  const members = Map.groupBy([...profiles, ...blanks], (r) => r.era_id);
  const byEra = new Map(eras.map((e) => [e.name, members.get(e.id) ?? []]));
  byEra.set(main, originals);
  return { byEra, byName: Map.groupBy(originals, (p) => p.name), byId: new Map(originals.map((p) => [p.id, p])) };
}

function select(input, index) {
  if (input.groups === undefined) return readList(input, 'residents', { min: 1, max: MAX_SEATS });
  if (input.residents !== undefined) reject('請選擇按紀元或按居民指定，兩種方式只能選一種。');
  const seen = new Set();
  const ids = [];
  for (const row of readList(input, 'groups', { min: 1, max: MAX_SEATS })) {
    const group = readObject({ row }, 'row');
    onlyFields(group, ['era', 'count']);
    const name = readText(group, 'era', { max: 40 }).normalize('NFKC');
    const members = index.byEra.get(name);
    if (!members?.length || seen.has(name)) reject(`紀元「${name}」不存在、沒有居民或重複選取。`);
    seen.add(name);
    const count = readInteger(group, 'count', { min: 1, max: Math.min(MAX_SEATS, members.length), fallback: members.length });
    if (ids.length + count > MAX_SEATS) reject(`每個世界最多 ${MAX_SEATS} 位居民。`);
    ids.push(...members.slice(0, count).map((r) => r.id));
  }
  return ids;
}

function resolveAssignment(tx, item, index) {
  const { resident, ...input } = item;
  if (resident !== undefined) {
    if (input.resident_id !== undefined) reject('請只用一種方式指定居民。');
    const matches = index.byName.get(readText(item, 'resident', { max: 40 }));
    if (matches?.length !== 1) reject('在本紀元找不到唯一的在籍居民，請核對姓名或改用居民編號。');
    input.resident_id = matches[0].id;
  }
  if (input.resident_id !== undefined) input.resident_id = readText(input, 'resident_id', { max: 40 });
  const task = queueAssignment(tx, input);
  const person = index.byId.get(task.resident_id);
  if (task.resident_id && !person) reject('交辦任務只能指定本紀元的在籍居民。');
  if (person) tx.require('residents', { ...person, status: 'active' });
  const { title, brief, deliverable } = task;
  return { task, summary: { title, brief, deliverable, resident: person?.name ?? null } };
}

function describeWorld(input, { world, seats, roster }, main) {
  const { name, template, mode, purpose, guidelines, config, limits, freeze_memory } = world;
  const people = seats.map((p) => ({ name: p.name, era: p.era ?? main }));
  const summary = {
    name, template, mode, purpose, guidelines, config, people, freeze_memory, seed: input.seed ?? null,
    parallelism: limits.parallelism ?? seats.length, max_rounds: limits.max_rounds,
    research: { condition: input.research.condition ?? 'full', learning: input.research.learning ?? false },
  };
  return { summary, id: world.id, sources: roster.seats.map((s) => s.resident_id) };
}

async function stage(tx, design) {
  onlyFields(design, ['worlds', 'tasks']);
  const worlds = readList(design, 'worlds', { max: 24, fallback: [] });
  const tasks = readList(design, 'tasks', { max: 200, fallback: [] });
  if (!worlds.length && !tasks.length) reject('請提供至少一個世界或一件任務。');
  const main = mainListName(tx.ctx);
  const index = await directory(tx.store, main);
  const view = { worlds: [], tasks: [] };
  const result = { worlds: [], tasks: [] };
  const sources = [];
  let count = 0;
  for (const [i, item] of worlds.entries()) {
    const plan = await atRow(item, '世界', i, async (row) => {
      const residents = select(row, index);
      count += residents.length;
      if (count > 288) reject('同一批世界合計最多容納 288 位居民，請分批匯入。');
      const { groups, ...fields } = row;
      const input = { ...fields, residents, research: readObject(row, 'research', {}) };
      return describeWorld(input, await draftWorld(tx, input), main);
    });
    sources.push(plan.sources);
    view.worlds.push(plan.summary);
    result.worlds.push({ world_id: plan.id, name: plan.summary.name });
  }
  for (const [i, item] of tasks.entries()) {
    const { task, summary } = await atRow(item, '任務', i, (input) => resolveAssignment(tx, input, index));
    view.tasks.push(summary);
    sources.push(task.resident_id);
    result.tasks.push({ task_id: task.id, title: task.title });
  }
  const fingerprint = await hashOf(design);
  const preview = await hashOf({ fingerprint, view, sources, ...(tx.ctx.space && { space: tx.ctx.space.id }) });
  return { fingerprint, preview, view, result };
}

async function previous(tx, fingerprint) {
  const imports = await tx.store.list('events', { where: receipt, columns: ['data'] });
  tx.require('events', receipt, imports.length);
  return imports.find(({ data }) => data.fingerprint === fingerprint)?.data;
}

export function previewDesign(ctx, design) {
  return previewCommand(ctx, async (tx) => {
    const { fingerprint, preview, view } = await stage(tx, design);
    return { ...view, preview, repeated: Boolean(await previous(tx, fingerprint)) };
  });
}

export function importDesign(ctx, input) {
  onlyFields(input, ['design', 'preview', 'publish_tasks']);
  const design = readObject(input, 'design');
  const token = readText(input, 'preview', { max: 64 });
  if (design.tasks?.length && input.publish_tasks !== true) reject('請勾選立即交辦任務，或先移除任務再預覽。');
  return transact(ctx, async (tx) => {
    const prior = await previous(tx, await hashOf(design));
    if (prior) return { worlds: prior.worlds, tasks: prior.tasks, repeated: true };
    const { fingerprint, preview, result } = await stage(tx, design);
    if (token !== preview) reject('設計或名單已改變，請重新預覽。');
    tx.event(AEON_LOG, { kind: receipt.kind, actor: ADMIN, data: { fingerprint, ...result } });
    return { ...result, repeated: false };
  });
}
