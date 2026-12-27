// Worlds the way the pages list them: a page of short rows at a time, and numbers that count every world there is.
// Nothing here reads a log or the state of a world.
import { isStudy } from './identity.mjs';
import { countEach, cut, namesAt, pageStart } from './lookup.mjs';
import { describeProgress } from './progress.mjs';
import { UNFINISHED } from './task-lists.mjs';
import { templateById } from '../templates/index.mjs';
import { compareSeats } from '../templates/shape.mjs';

const ROW = ['id', 'name', 'template', 'purpose', 'limits', 'status', 'pause_reason', 'round', 'round_status', 'demo', 'created_at', 'updated_at', 'progress'];
const STATUSES = ['running', 'paused', 'limit_reached', 'draft', 'finished'];
const GOING = { status: { ne: 'finished' } };
const SHOWN = { going: GOING, over: { status: 'finished' } };

const PAGE = 50;
const IN_LAB = 30;
const MOST_ALONE = 40; // residents that can still be told apart in one row
const MOST_BARS = 20;
const MOST_NAMES = 5;
const LONGEST = 160;

const worksAlone = ({ template }) => templateById(template).meta.mode === 'episode';

function progressOf(world, people = {}) {
  if (!worksAlone(world)) return describeProgress(world);
  const seats = Object.keys(people).sort(compareSeats);
  const { alone, ...numbers } = describeProgress(world, seats);
  return { ...numbers, alone: seats.length > MOST_ALONE ? null : alone.map(([steps, finished], index) => ({ name: people[seats[index]].name, steps, finished: finished === 1 })) };
}

// Every seat of a study has the same condition.
async function studiesOf(store, ids) {
  const rows = await store.list('research_copies', { where: { world_id: { in: ids.filter(isStudy) } }, per: 'world_id', limit: 1, columns: ['world_id', 'condition', 'learning', 'comparison_id'] });
  return new Map(rows.map(({ world_id: id, ...study }) => [id, study]));
}

// Works on whole worlds too, for the page of a single one.
export async function describeWorlds(store, worlds) {
  const ids = worlds.map(({ id }) => id);
  const here = { world_id: { in: ids } };
  const [waiting, alerts, seats, studies, people] = await Promise.all([
    store.countBy('tasks', 'world_id', { ...here, status: UNFINISHED }),
    store.countBy('alerts', 'world_id', { ...here, status: 'open' }),
    store.countBy('seats', 'world_id', here),
    studiesOf(store, ids),
    namesAt(store, { world_id: { in: worlds.filter(worksAlone).map(({ id }) => id) } }),
  ]);
  return worlds.map((world) => {
    const { name, mode } = templateById(world.template).meta;
    const study = studies.get(world.id);
    return {
      ...world, ...(study && { research: study }),
      template_name: name, template_mode: mode, progress: progressOf(world, people.get(world.id)),
      residents: seats.get(world.id) ?? 0, waiting: waiting.get(world.id) ?? 0, open_alerts: alerts.get(world.id) ?? 0,
    };
  });
}

const describeRows = async (store, rows) => describeWorlds(store, rows.map((world) => ({ ...world, purpose: cut(world.purpose, LONGEST) })));

// Nothing goes on in these until the admin does something.
const needsAdmin = ({ status, round_status: round }) => status !== 'running' || round !== 'collecting';

async function summarise(store) {
  const [byStatus, going, waiting] = await Promise.all([
    countEach(store, 'worlds', 'status', STATUSES),
    store.list('worlds', { where: GOING, order: '-rowid', columns: ['id', 'name', 'status', 'round_status'] }),
    store.countBy('tasks', 'world_id', { status: UNFINISHED }),
  ]);
  const stopped = going.filter(needsAdmin);
  const busy = going.map(({ id, name }) => ({ id, name, waiting: waiting.get(id) ?? 0 })).filter(({ waiting: count }) => count > 0);
  return {
    by_status: byStatus,
    needs_you: { count: stopped.length, names: stopped.slice(0, MOST_NAMES).map(({ name }) => name) },
    waiting: { total: busy.reduce((sum, { waiting: count }) => sum + count, 0), worlds: busy.toSorted((left, right) => right.waiting - left.waiting).slice(0, MOST_BARS) },
  };
}

// show: 'going' for the worlds that have not ended, 'over' for the others. The newest first.
export async function listWorlds({ store }, show, { from = 0, limit = PAGE } = {}) {
  const where = SHOWN[show] ?? {};
  const total = await store.count('worlds', where);
  const start = pageStart(from, limit, total);
  const [rows, summary] = await Promise.all([store.list('worlds', { where, order: '-rowid', offset: start, limit, columns: ROW }), summarise(store)]);
  return { worlds: await describeRows(store, rows), total, from: start, summary };
}

// For a place where one of all worlds is picked. hosted: every round there needs a host. study: the world works with
// research copies, so only a key for that very world reaches it.
export async function nameWorlds({ store }) {
  const rows = await store.list('worlds', { order: '-rowid', columns: ['id', 'name', 'status', 'template'] });
  return { worlds: rows.map(({ template, ...world }) => ({ ...world, hosted: templateById(template).meta.hosted, study: isStudy(world.id) })) };
}

// The worlds of the lab: what goes on comes first, then the latest ones that ended.
export async function worldsAtWork(store) {
  const going = await store.list('worlds', { where: GOING, order: '-rowid', columns: ROW });
  const first = going.toSorted((left, right) => STATUSES.indexOf(left.status) - STATUSES.indexOf(right.status)).slice(0, IN_LAB);
  const room = IN_LAB - first.length;
  const ended = room ? await store.list('worlds', { where: SHOWN.over, order: '-rowid', limit: room, columns: ROW }) : [];
  return { counts: await countEach(store, 'worlds', 'status', STATUSES), worlds: await describeRows(store, [...first, ...ended]) };
}
