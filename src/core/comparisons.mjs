// The latest comparisons of all residents, for the lab: who was compared, what each group was given to remember, and
// how far it has come. The whole report of one is part of the resident's own page.
import { rowsById } from './lookup.mjs';
import { CONDITIONS } from './research.mjs';
import { describeWorlds } from './world-lists.mjs';

const SHOWN = 6;
const WORLD = ['id', 'name', 'template', 'status', 'round', 'progress', 'created_at'];

const groupOf = (copy, world, memories) => ({
  condition: copy.condition, world_id: copy.world_id, status: world.status, memories,
  is_done: world.progress.done === world.progress.all,
});

// The three groups of a comparison are written together, so the newest rows always hold whole comparisons.
export async function latestComparisons(store) {
  const copies = await store.list('research_copies', { where: { comparison_id: { gt: '' } }, order: '-rowid', limit: SHOWN * CONDITIONS.length });
  if (!copies.length) return [];
  const [people, rows] = await Promise.all([
    rowsById(store, 'residents', copies.flatMap(({ resident_id: copy, source_id: original }) => [copy, original]), ['id', 'name', 'color', 'head_version']),
    rowsById(store, 'worlds', copies.map(({ world_id: id }) => id), WORLD),
  ]);
  const [worlds, versions] = await Promise.all([
    describeWorlds(store, [...rows.values()]),
    rowsById(store, 'memory_versions', copies.map(({ resident_id: id }) => people.get(id).head_version), ['id', 'size']),
  ]);
  const worldOf = new Map(worlds.map((world) => [world.id, world]));
  const describe = (copy) => groupOf(copy, worldOf.get(copy.world_id), versions.get(people.get(copy.resident_id).head_version).size);
  return Array.from(Map.groupBy(copies, ({ comparison_id: id }) => id), ([id, own]) => {
    const { id: resident_id, name, color } = people.get(own[0].source_id);
    return {
      id, resident_id, name, color, created_at: worldOf.get(own[0].world_id).created_at,
      groups: own.map(describe).toSorted((left, right) => CONDITIONS.indexOf(left.condition) - CONDITIONS.indexOf(right.condition)),
    };
  });
}
