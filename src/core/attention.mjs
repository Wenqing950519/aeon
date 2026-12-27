// What waits for the admin, the most serious first. Every page shows how many there are; the first page lists them.
import { LEVELS, WAITING } from './alert-lists.mjs';
import { ORIGINALS } from './identity.mjs';
import { readGroups, rowsById } from './lookup.mjs';
import { readOptions } from './settings.mjs';
import { tidyNotices } from './tidy.mjs';

const MOST = 50;

const notice = (kind, severity, target, text) => ({ kind, severity, target_type: target.type, target_id: target.id, text });

const WORLD_NOTICES = [
  [({ status }) => status === 'draft', 'world_draft', 'info', (name) => `「${name}」還沒開始。`],
  [({ status }) => status === 'paused', 'world_paused', 'warn', (name) => `「${name}」已暫停。`],
  [({ status }) => status === 'limit_reached', 'world_limit', 'info', (name) => `「${name}」的回合數用完了，可以加回合或結束。`],
  [({ round_status: round }) => round === 'ready', 'world_ready', 'warn', (name) => `「${name}」大家都交了，等你結算。`],
  [({ round_status: round }) => round === 'hosting', 'world_host', 'warn', (name) => `「${name}」在等主持人決定結果。`],
  [({ round_status: round }) => round === 'idle', 'world_idle', 'warn', (name) => `「${name}」停在兩回合之間，等你開下一回合。`],
];

function worldNotices(worlds) {
  return worlds.flatMap((world) => {
    const match = WORLD_NOTICES.find(([applies]) => applies(world));
    return match ? [notice(match[1], match[2], { type: 'world', id: world.id }, match[3](world.name))] : [];
  });
}

// The groups of a comparison belong together: one line for all that have not started, leading to the resident's page.
async function comparisonNotices(store, drafts) {
  if (!drafts.length) return { grouped: [], items: [] };
  const copies = await store.list('research_copies', { where: { world_id: { in: drafts.map(({ id }) => id) }, comparison_id: { gt: '' } }, columns: ['world_id', 'source_id', 'comparison_id'] });
  const residents = await rowsById(store, 'residents', copies.map(({ source_id: id }) => id), ['id', 'name']);
  const items = [...Map.groupBy(copies, ({ comparison_id: id }) => id).values()].map((own) => notice(
    'comparison_draft', 'info', { type: 'resident', id: own[0].source_id }, `${residents.get(own[0].source_id).name}的比較有 ${own.length} 組還沒開始。`,
  ));
  return { grouped: copies.map(({ world_id: id }) => id), items };
}

// The notice of a world at its limit says the same as its alert, and leads to the button that solves it.
async function alertNotices(store, worlds) {
  const stopped = worlds.filter(({ status }) => status === 'limit_reached').map(({ id }) => id);
  const [{ rows: alerts, total }, said] = await Promise.all([
    readGroups(store, 'alerts', WAITING, { from: 0, limit: MOST, order: '-rowid' }),
    store.count('alerts', { status: 'open', rule: 'limit_reached', world_id: { in: stopped } }),
  ]);
  const others = alerts.filter(({ rule, world_id: id }) => rule !== 'limit_reached' || !stopped.includes(id));
  return { total: total - said, items: others.map(({ id, severity, summary }) => notice('alert', severity, { type: 'alert', id }, summary)) };
}

async function lessonNotices(store) {
  const pending = await store.countBy('lessons', 'resident_id', { status: 'pending' });
  const residents = await rowsById(store, 'residents', [...pending.keys()], ['id', 'name']);
  return [...pending].map(([id, count]) => notice('pending_lesson', 'warn', { type: 'resident', id }, `${residents.get(id).name}有 ${count} 條心得等你審核。`));
}

// A research copy ends with its study, so there is nothing to tidy up for.
async function memoryNotices(store) {
  const { memory_limit: limit } = await readOptions(store);
  const residents = await store.list('residents', { where: { id: ORIGINALS, status: 'active' }, columns: ['id', 'name', 'head_version'] });
  const full = await store.list('memory_versions', { where: { id: { in: residents.map((row) => row.head_version) }, size: { gt: limit - 1 } }, columns: ['resident_id'] });
  const ids = new Set(full.map(({ resident_id: id }) => id));
  return residents.filter(({ id }) => ids.has(id)).map(({ id, name }) =>
    notice('memory_full', 'info', { type: 'resident', id }, `${name}的記憶已滿 ${limit} 條，可以交辦一件「整理記憶」。`));
}

// { items: the first ones, total: how many there are }
export async function listAttention(store) {
  const worlds = await store.list('worlds', { where: { status: { ne: 'finished' } }, order: '-rowid', columns: ['id', 'name', 'status', 'round_status'] });
  const drafts = worlds.filter(({ status }) => status === 'draft');
  const [alerts, comparisons, ...others] = await Promise.all([
    alertNotices(store, worlds), comparisonNotices(store, drafts), tidyNotices(store), lessonNotices(store), memoryNotices(store),
  ]);
  const rest = [...worldNotices(worlds.filter(({ id }) => !comparisons.grouped.includes(id))), ...comparisons.items, ...others.flat()];
  const items = [...alerts.items, ...rest].sort((left, right) => LEVELS.indexOf(left.severity) - LEVELS.indexOf(right.severity));
  return { items: items.slice(0, MOST), total: alerts.total + rest.length };
}
