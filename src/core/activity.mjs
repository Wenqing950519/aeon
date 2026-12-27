// The activity logs the way the pages read them: every entry with the names it needs, who caused it, and which part of
// AEON it is about.
import { mustFind } from './errors.mjs';
import { namesAt, namesIn, rowsById } from './lookup.mjs';
import { AEON_LOG } from './tx.mjs';

const GROUPS = {
  decisions: ['decision', 'step', 'action_refused'],
  worlds: ['world_created', 'world_started', 'world_finished', 'world_paused', 'world_resumed', 'world_rounds_changed', 'world_parallelism_changed', 'round_opened', 'round_settled', 'limit_reached', 'market_cleared', 'host_needed', 'ruling', 'script_called'],
  learning: ['lesson_proposed', 'lesson_approved', 'lesson_rejected', 'memory_edit', 'memory_restore', 'memory_reset', 'memory_declined'],
  tasks: ['assignment_created', 'assignment_reported', 'assignment_cancelled', 'lease_expired'],
  alerts: ['alert_raised', 'alert_acked'],
};
const REST = 'aeon'; // residents, keys and settings: everything that is in no other group
const GROUP_OF = new Map(Object.entries(GROUPS).flatMap(([group, kinds]) => kinds.map((kind) => [kind, group])));
const groupOf = (kind) => GROUP_OF.get(kind) ?? REST;

// Things the admin did that changed the course of a world, a resident or AEON, beyond running it normally.
const STEPS_IN = [
  'decision', 'step', 'ruling', 'world_paused', 'world_resumed', 'world_rounds_changed', 'world_finished', 'aeon_paused', 'aeon_resumed',
  'memory_edit', 'memory_restore', 'memory_reset', 'memory_declined', 'lesson_approved', 'lesson_rejected', 'resident_changed', 'resident_retired',
  'alert_acked', 'rules_changed', 'settings_changed', 'key_revoked', 'key_renewed', 'assignment_cancelled', 'demo_cleared', 'backup_imported', 'copy_restored',
];
const STEPPED_IN = 'stepped-in';

const COLUMNS = ['world_id', 'seq', 'round', 'kind', 'actor', 'data', 'at', 'who'];
const PAGE = 50;
const SHARE_OF = 1000;

// The parts of an entry that can name somebody by a code, and the parts a list of entries can do without: they hold
// something for every seat of the world.
const MENTIONS = ['seat', 'action', 'ruling', 'forced'];
const BULKY = ['settings', 'seats', 'awake', 'results', 'priority'];

const isOfWorld = ({ world_id: id }) => id !== AEON_LOG;

async function describeEntries(store, events) {
  const keyOf = ({ actor }) => (actor.kind === 'key' ? actor.id : null);
  const [worlds, residents, keys] = await Promise.all([
    rowsById(store, 'worlds', events.filter(isOfWorld).map(({ world_id: id }) => id), ['id', 'name']),
    rowsById(store, 'residents', events.map(({ data }) => data.resident_id), ['id', 'name', 'color']),
    rowsById(store, 'keys', events.map(keyOf), ['id', 'label']),
  ]);
  return events.map((event) => {
    const resident = residents.get(event.data.resident_id);
    return {
      ...event, group: groupOf(event.kind), stepped_in: event.who === 'admin' && STEPS_IN.includes(event.kind),
      world_name: worlds.get(event.world_id)?.name ?? null, actor_label: keys.get(keyOf(event))?.label ?? null,
      resident_name: resident?.name ?? null, resident_color: resident?.color ?? null,
    };
  });
}

// Entries from any place, each with the people it mentions.
async function describeLatest(store, events) {
  const [entries, people] = await Promise.all([
    describeEntries(store, events),
    namesIn(store, events.filter(isOfWorld).map((event) => ({ world: event.world_id, text: JSON.stringify(MENTIONS.map((field) => event.data[field])) }))),
  ]);
  return entries.map(({ data, ...entry }) => ({
    ...entry, people: people.get(entry.world_id) ?? {}, data: Object.fromEntries(Object.entries(data).filter(([field]) => !BULKY.includes(field))),
  }));
}

export const latestEntries = async (store, limit) => describeLatest(store, await store.list('events', { order: '-rowid', limit, columns: COLUMNS }));

// The newest entries of any other kind. Where these kinds fill the logs it stops looking after a while, because on a
// long history every entry passed over costs time.
const LOOKED_THROUGH = 400;
export async function latestBesides(store, kinds, limit) {
  const [newest] = await store.list('events', { order: '-rowid', limit: 1, columns: ['rowid'] });
  if (!newest) return [];
  const where = { rowid: { gt: newest.rowid - LOOKED_THROUGH }, kind: { nin: kinds } };
  return describeLatest(store, await store.list('events', { where, order: '-rowid', limit, columns: COLUMNS }));
}

// One log from its beginning, whole and in order, for whoever follows it. `people` maps the codes inside it to names.
export async function listEvents({ store }, id, { after, limit, kind }) {
  if (id !== AEON_LOG) mustFind(await store.get('worlds', { id }), 'world');
  // One more than asked for shows whether there is a next page, without counting the rest of the log.
  const where = { world_id: id, seq: { gt: after }, ...(kind && { kind }) };
  const found = await store.list('events', { where, order: 'seq', limit: limit + 1, columns: [...COLUMNS, 'prev_hash', 'hash'] });
  const events = found.slice(0, limit);
  const [entries, people] = await Promise.all([describeEntries(store, events), namesAt(store, { world_id: id })]);
  return { events: entries, people: people.get(id) ?? {}, last_seq: events.at(-1)?.seq ?? after, has_more: found.length > limit };
}

function kindsOf(group, onlySteps) {
  if (onlySteps) return { kind: { in: STEPS_IN.filter((kind) => !group || groupOf(kind) === group) } };
  if (!group) return {};
  return { kind: group === REST ? { nin: [...GROUP_OF.keys()] } : { in: GROUPS[group] ?? [] } };
}

async function countShare(store, where, order) {
  const rows = await store.list('events', { where, order, limit: SHARE_OF, columns: ['who'] });
  return Object.fromEntries([...Map.groupBy(rows, ({ who }) => who)].map(([who, own]) => [who, own.length]));
}

// Every name an entry can call this resident by: their own, and the place they have in each world.
async function namesFor(store, resident) {
  const seats = await store.list('seats', { where: { resident_id: resident }, columns: ['world_id', 'seat'] });
  return [resident, ...seats.map(({ world_id: world, seat }) => `${world} ${seat}`)];
}

// All logs in one list, the newest first. world: one of them, 'aeon' for the one that belongs to no world. key: only what
// came through this connection. resident: only what is about this one. since and until: the first and the last moment.
// Entries keep coming in, so whoever turns to an older page names the moment the first page was read, and the pages
// stay the same.
export async function listActivity({ store }, { world, who, group, key, resident, since, until }, { from = 0, limit = PAGE }) {
  const isStep = who === STEPPED_IN;
  const place = {
    ...(world && { world_id: world === REST ? AEON_LOG : world }),
    ...((since || until) && { at: { ...(since && { gte: since }), ...(until && { lte: until }) } }),
    ...(key && { author: key }),
    ...(resident && { about: { in: await namesFor(store, resident) } }),
  };
  const order = world ? '-seq' : '-rowid';
  const wanted = { ...place, ...kindsOf(group, isStep), ...(who && { who: isStep ? 'admin' : who }) };
  const [found, share] = await Promise.all([
    store.list('events', { where: wanted, order, offset: from, limit: limit + 1, columns: COLUMNS }),
    countShare(store, { ...place, ...kindsOf(group, false) }, order),
  ]);
  const events = found.slice(0, limit);
  return { entries: await describeLatest(store, events), from, has_more: found.length > limit, until: until ?? events[0]?.at ?? null, share };
}
