// The numbers beside every page, and the lab: how far the worlds are, what was compared, and what just happened.
import { latestEntries } from './activity.mjs';
import { describeAeon } from './aeon.mjs';
import { LEVELS } from './alert-lists.mjs';
import { listAttention } from './attention.mjs';
import { latestComparisons } from './comparisons.mjs';
import { ORIGINALS } from './identity.mjs';
import { countEach, tasksPerResident } from './lookup.mjs';
import { UNFINISHED } from './task-lists.mjs';
import { isoTime } from './tx.mjs';
import { worldsAtWork } from './world-lists.mjs';

const MOST_BARS = 20;
const LATEST = 20;

// Every page asks for this every few seconds, so it stays small and reads nothing that grows with the history.
export async function overview(ctx) {
  const { store } = ctx;
  const [aeon, tasks, residents, worlds, running, lessons, alerts, keys, attention, demo] = await Promise.all([
    describeAeon(ctx),
    countEach(store, 'tasks', 'status', UNFINISHED.in, { status: UNFINISHED }),
    store.count('residents', { id: ORIGINALS, status: 'active' }),
    store.count('worlds'),
    store.count('worlds', { status: 'running' }),
    store.count('lessons', { status: 'pending' }),
    store.count('alerts', { status: 'open' }),
    store.count('keys', { revoked_at: null, expires_at: { gt: isoTime(ctx.now()) } }),
    listAttention(store),
    store.get('settings', { key: 'demo' }),
  ]);
  return {
    aeon,
    counts: { residents, worlds, running_worlds: running, open_tasks: tasks.open, claimed_tasks: tasks.claimed, pending_lessons: lessons, open_alerts: alerts, active_keys: keys },
    needs_you: attention.total,
    has_demo: Boolean(demo),
  };
}

// The residents who finished most, or everybody while there are few.
function busiest(residents, tasks) {
  const all = residents.map((resident) => ({ ...resident, tasks_done: tasks.get(resident.id)?.get('done') ?? 0 }));
  return all.length > MOST_BARS ? all.sort((left, right) => right.tasks_done - left.tasks_done).slice(0, MOST_BARS) : all;
}

const TASK_STATES = ['open', 'claimed', 'done', 'skipped', 'cancelled'];

const inAll = (tasks, state) => [...tasks.values()].reduce((sum, states) => sum + (states.get(state) ?? 0), 0);

export async function lab({ store }) {
  const [{ counts, worlds }, people, perResident, lessons, alerts, comparisons, recent] = await Promise.all([
    worldsAtWork(store),
    store.list('residents', { where: { id: ORIGINALS, status: 'active' }, columns: ['id', 'name', 'color'] }),
    tasksPerResident(store),
    countEach(store, 'lessons', 'status', ['pending', 'approved', 'rejected']),
    countEach(store, 'alerts', 'severity', LEVELS, { status: 'open' }),
    latestComparisons(store),
    latestEntries(store, LATEST),
  ]);
  const tasks = Object.fromEntries(TASK_STATES.map((state) => [state, inAll(perResident, state)]));
  return { counts: { worlds: counts, tasks, lessons, alerts }, worlds, residents: busiest(people, perResident), comparisons, recent };
}
