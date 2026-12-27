// Lessons the way the pages list them: a page at a time, with the names they need and numbers that count all of them.
import { isCopy } from './identity.mjs';
import { countEach, readGroups, rowsById } from './lookup.mjs';

const PAGE = 50;
const MOST_BARS = 20;
const PENDING = { status: 'pending' };
const FLAGGED = { ...PENDING, flags: { ne: [] } };

// Waiting ones: whatever looks suspicious, then the others, the oldest first. The rest: the latest decision first.
const KINDS = {
  pending: { groups: [FLAGGED, { ...PENDING, flags: [] }], order: 'rowid' },
  decided: { groups: [{ status: { ne: 'pending' } }], order: '-reviewed_at' },
  approved: { groups: [{ status: 'approved' }], order: '-reviewed_at' },
  rejected: { groups: [{ status: 'rejected' }], order: '-reviewed_at' },
};
const ALL = { groups: [{}], order: '-rowid' };

const AUTHOR = ['id', 'name', 'color', 'status'];
const neighbor = ({ source: { ops } }) => Array.isArray(ops) && ops.find((op) => op?.kind === 'relation')?.subject;

async function describeLessons(store, lessons) {
  const [residents, worlds, keys] = await Promise.all([
    rowsById(store, 'residents', lessons.flatMap((lesson) => [lesson.resident_id, neighbor(lesson)]), AUTHOR),
    rowsById(store, 'worlds', lessons.map(({ source }) => source.world_id), ['id', 'name']),
    rowsById(store, 'keys', lessons.map(({ proposed_by: by }) => by), ['id', 'label']),
  ]);
  return lessons.map((lesson) => {
    const { name, color, status } = residents.get(lesson.resident_id);
    const subject = neighbor(lesson);
    return {
      ...lesson, resident_name: name, resident_color: color, resident_status: status, research: isCopy(lesson.resident_id),
      ...(subject && { relation_name: residents.get(subject)?.name ?? null }),
      world_name: worlds.get(lesson.source.world_id)?.name ?? null, key_label: keys.get(lesson.proposed_by)?.label ?? null,
    };
  });
}

// residents: who wrote the ones that wait, whoever has most first.
async function summarise(store, own) {
  const [byStatus, flagged, authors] = await Promise.all([
    countEach(store, 'lessons', 'status', ['pending', 'approved', 'rejected'], own),
    store.count('lessons', { ...own, ...FLAGGED }),
    store.countBy('lessons', 'resident_id', { ...own, ...PENDING }),
  ]);
  const most = [...authors].sort(([, left], [, right]) => right - left).slice(0, MOST_BARS);
  const residents = await rowsById(store, 'residents', most.map(([id]) => id), AUTHOR);
  return { by_status: byStatus, flagged, residents: most.map(([id, pending]) => ({ ...residents.get(id), research: isCopy(id), pending })) };
}

// status: one of the kinds above, or none for every lesson, the newest first.
export async function listLessons({ store }, { status, resident }, { from = 0, limit = PAGE } = {}) {
  const own = resident ? { resident_id: resident } : {};
  const { groups, order } = KINDS[status] ?? ALL;
  const [{ rows, ...place }, summary] = await Promise.all([
    readGroups(store, 'lessons', groups.map((where) => ({ ...own, ...where })), { from, limit, order }),
    summarise(store, own),
  ]);
  return { lessons: await describeLessons(store, rows), ...place, summary };
}
