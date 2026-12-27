// Whose work is in the sample data: the one place that decides what may go when the sample is cleared.
//
// The activity log says who did each thing. What a person did to a sample world or resident, pasted there or had their AI
// do there is work of theirs and stays, unless LOOKING names that entry and everything it says. So a kind of entry that is
// new, or a known one that says more than it used to, counts as work: whoever forgets this file keeps too much, never too
// little. test/demo-work.test.mjs goes through everything a person can send.
import { NO_REASON } from './alerts.mjs';
import { hashOf } from './canonical.mjs';
import { AUTOMATIC } from './lessons.mjs';
import { groupOf } from './life-scope.mjs';
import { AEON_LOG } from './tx.mjs';

const always = () => true;
const DECISION = ['seat', 'resident_id', 'task_id', 'action', 'via', 'client', 'model', 'key_id', 'memory_version', 'memory_hash', 'forced'];

// Looking around: what the administrator can do with the sample and leave nothing of their own, with all that such an
// entry says and, where that depends, when it is so.
const LOOKING = {
  world_created: { says: ['settings', 'limits', 'seats', 'state_hash'] },
  world_started: { says: [] },
  round_opened: { says: ['awake', 'woken', 'state_hash'] },
  round_settled: { says: ['results', 'forced', 'state_hash'] },
  script_called: { says: [] },
  // A turn the administrator did not wait for.
  decision: { says: DECISION, when: ({ forced }) => forced },
  step: { says: [...DECISION, 'step', 'observation', 'done', 'state_hash'], when: ({ forced }) => forced },
  world_paused: { says: ['reason', 'default_reason'], when: ({ reason, default_reason: blank }) => blank === true && reason === NO_REASON },
  world_resumed: { says: ['limits'] },
  world_rounds_changed: { says: ['max_rounds'] },
  world_parallelism_changed: { says: ['parallelism'] },
  world_finished: { says: ['reason'] },
  alert_acked: { says: ['alert_id', 'rule', 'severity', 'summary', 'note'], when: ({ note }) => !note },
  resident_created: { says: ['resident_id', 'name', 'memory_version', 'demo', 'origin_hash', 'batch'] },
  resident_retired: { says: ['resident_id'] },
  // Saying yes or no to what the sample itself proposed.
  lesson_approved: { says: ['lesson_id', 'resident_id', 'memory_version', 'edited'], when: ({ edited }) => !edited },
  lesson_rejected: { says: ['lesson_id', 'resident_id', 'note'], when: ({ note }) => !note },
  // Whether it still works is looked up.
  key_created: { says: ['key_id', 'label', 'scope', 'world_id', 'resident_id', 'resident_ids', 'step_limit'] },
};

function isLooking({ who, kind, data }) {
  const known = who === 'admin' && LOOKING[kind];
  return Boolean(known) && Object.keys(data).every((name) => known.says.includes(name)) && (known.when ?? always)(data);
}

// What was done, by the name it has in the answer. An AI or an answer pasted for one is named as such.
const DONE = {
  alert_acked: 'alert', world_paused: 'pause', ruling: 'ruling', resident_changed: 'profile',
  memory_edit: 'memory', memory_restore: 'memory', memory_reset: 'memory', memory_declined: 'memory',
  lesson_approved: 'lesson', lesson_rejected: 'lesson',
};
const BEGINS = [['life_', 'life'], ['assignment_', 'task']];

const nameOf = ({ who, kind }) => BEGINS.find(([start]) => kind.startsWith(start))?.[1] ?? (who === 'admin' ? DONE[kind] ?? 'other' : who);

// Something that is not part of the sample still needs a resident with one of these.
const NEEDED = ['world', 'sample', 'life'];

// Everything people and their AIs did there. The commit fails if anything is added before it lands.
async function entriesIn(tx, where, about) {
  const columns = [about, 'kind', 'who', 'hash'];
  const [own, others] = await Promise.all([
    tx.store.list('events', { where: { ...where, who: 'admin' }, columns: [...columns, 'data'] }),
    tx.store.list('events', { where: { ...where, who: { in: ['paste', 'ai'] } }, columns }),
  ]);
  tx.require('events', { ...where, who: { in: ['admin', 'paste', 'ai'] } }, own.length + others.length);
  return [...own, ...others].map((entry) => [entry[about], isLooking(entry) ? null : nameOf(entry), entry.hash]);
}

// A note on approval is stored on the lesson, not in the event. Only an automatic approval of that
// very lesson accounts for the system's own words. An older record with no such evidence stays.
async function personalLessons(store, people, lessons) {
  const automatic = new Map();
  if (lessons.some(({ note }) => note === AUTOMATIC)) {
    const where = { world_id: AEON_LOG, about: { in: people }, kind: 'lesson_approved', who: 'system' };
    for (const { actor, data } of await store.list('events', { where, columns: ['actor', 'data'] })) {
      if (actor.kind === 'system') automatic.set(data.lesson_id, data);
    }
  }
  return lessons.filter(({ id, resident_id: resident, version_id: version, text, final_text: final, note }) => {
    if ((final ?? text) !== text) return true;
    if (!note) return false;
    const match = automatic.get(id);
    return note !== AUTOMATIC || !match || match.resident_id !== resident || match.memory_version !== version;
  });
}

// What no entry tells, or not in so many words.
async function rowsAbout(tx, worlds, people) {
  const own = { resident_id: { in: people } };
  const working = { revoked_at: null, expires_at: { gt: tx.at } };
  const [seats, samples, lessons, keys] = await Promise.all([
    tx.store.list('seats', { where: own, columns: ['world_id', 'resident_id'] }),
    tx.store.list('snapshots', { where: own, columns: ['resident_id'] }),
    tx.store.list('lessons', { where: own, columns: ['id', 'resident_id', 'version_id', 'text', 'final_text', 'note'] }),
    tx.store.list('keys', { where: working, columns: ['world_id', 'resident_id', 'resident_ids'] }),
  ]);
  tx.require('seats', own, seats.length);
  tx.require('snapshots', own, samples.length);
  tx.require('keys', working, keys.length);
  const told = [
    ...seats.filter(({ world_id: id }) => !worlds.includes(id)).map(({ resident_id: id }) => [id, 'world']),
    ...samples.map(({ resident_id: id }) => [id, 'sample']),
    ...(await personalLessons(tx.store, people, lessons)).map(({ resident_id: id }) => [id, 'lesson']),
    ...keys.flatMap((key) => [key.world_id, key.resident_id, ...(groupOf(key) ?? [])]).map((id) => [id, 'key']),
  ];
  const scope = new Set([...worlds, ...people]);
  return { seats, lessons, told: told.filter(([id]) => scope.has(id)) };
}

// What would go and what stays, with the reasons. `also`: what the person saw on that list and gives up all the same.
export async function sortSample(tx, also = []) {
  const [worlds, residents] = await Promise.all([
    tx.store.list('worlds', { where: { demo: true }, columns: ['id', 'name'] }),
    tx.store.list('residents', { where: { demo: true }, columns: ['id', 'name', 'color'] }),
  ]);
  const [worldIds, residentIds] = [worlds, residents].map((rows) => rows.map(({ id }) => id));
  tx.require('worlds', { demo: true }, worlds.length);
  tx.require('residents', { demo: true }, residents.length);
  const [inWorlds, aboutResidents, { seats, told, lessons }] = await Promise.all([
    entriesIn(tx, { world_id: { in: worldIds } }, 'world_id'),
    entriesIn(tx, { world_id: AEON_LOG, about: { in: residentIds } }, 'about'),
    rowsAbout(tx, worldIds, residentIds),
  ]);
  const why = new Map([...worldIds, ...residentIds].map((id) => [id, new Set()]));
  const work = [...inWorlds, ...aboutResidents, ...told];
  // A second report for the same resident changes what is at stake even though the reason still reads "task".
  // Unrelated activity elsewhere does not invalidate an open dialog.
  const preview = await hashOf({ worlds, residents, work, seats, lessons });
  for (const [id, reason] of work) if (reason) why.get(id)?.add(reason);

  const staying = worlds.filter(({ id }) => why.get(id).size && !also.includes(id)).map(({ id }) => id);
  const mayGo = (id) => !NEEDED.some((reason) => why.get(id).has(reason));
  const theirs = residents.filter(({ id }) => why.get(id).size && !(also.includes(id) && mayGo(id))).map(({ id }) => id);
  // Whoever lives in a world that stays, stays with it.
  const housed = new Set(seats.filter(({ world_id: id }) => staying.includes(id)).map(({ resident_id: id }) => id));
  for (const id of housed) why.get(id).add('demo_world');
  const stays = new Set([...staying, ...theirs, ...housed]);
  const kept = [
    ...worlds.map((world) => ({ type: 'world', ...world, may_go: true, residents: seats.filter(({ world_id: id }) => id === world.id).length })),
    ...residents.map((resident) => ({ type: 'resident', ...resident, may_go: mayGo(resident.id) })),
  ].filter(({ id }) => stays.has(id)).map((one) => ({ ...one, why: [...why.get(one.id)] }));
  return { preview, goes: { worlds: worldIds.filter((id) => !stays.has(id)), residents: residentIds.filter((id) => !stays.has(id)) }, kept };
}
