// The first page: who lives here and what they chose last, what waits for the admin, what else happened lately, and
// whether anything real has happened in this AEON yet. It is asked for every few seconds, so the long parts of a life
// are only read for the few residents it shows.
import { latestBesides } from './activity.mjs';
import { listAttention } from './attention.mjs';
import { ORIGINALS } from './identity.mjs';
import { visibleLives } from './life-hold.mjs';
import { lifeStatus, summary } from './life-state.mjs';
import { districtLimit } from './parallelism.mjs';
import { readAeonState } from './settings.mjs';
import { AEON_LOG, isoTime } from './tx.mjs';

const RESIDENTS = 6;
const ENTRIES = 30;
const STANDING = ['resident_id', 'enabled', 'social', 'remaining', 'continuous', 'completed', 'wake_at', 'owner', 'lease_until', 'pending_id', 'last_active_at'];

// The residents' own time has its place beside these entries.
const OWN_TIME = ['life_taken', 'life_yielded', 'life_prepared', 'life_rechecked', 'life_committed'];

// What belonged to a resident or a world that was taken away, such as the samples, is no news any more.
const isStillHere = ({ world_id: world, world_name: worldName, resident_name: name, data }) => (world === AEON_LOG ? !data.resident_id || name !== null : worldName !== null);

// Somebody who has just moved in counts as news too.
const newestFirst = (moments) => (left, right) => moments.get(right.id).localeCompare(moments.get(left.id));

async function residentsNow(ctx, paused) {
  const { store } = ctx;
  const at = isoTime(ctx.now());
  const [people, lives] = await Promise.all([
    store.list('residents', { where: { id: ORIGINALS, status: 'active' }, order: '-rowid', columns: ['id', 'name', 'color', 'demo', 'created_at'] }),
    visibleLives(store, at, { columns: STANDING }),
  ]);
  const standing = new Map(lives.map((life) => [life.resident_id, life]));
  const moments = new Map(people.map(({ id, created_at: since }) => [id, standing.get(id)?.last_active_at ?? since]));
  const shown = people.toSorted(newestFirst(moments)).slice(0, RESIDENTS);
  const whole = new Map((await visibleLives(store, at, { where: { resident_id: { in: shown.map(({ id }) => id) } } })).map((life) => [life.resident_id, life]));
  const states = people.map(({ id }) => lifeStatus(standing.get(id), at, paused));
  const onBoard = people.filter(({ id }) => standing.get(id)?.enabled && standing.get(id).social);
  return {
    total: people.length,
    by_status: Object.fromEntries([...Map.groupBy(states, (state) => state)].map(([state, own]) => [state, own.length])),
    board: { ordinary: onBoard.some(({ demo }) => !demo), demo: onBoard.some(({ demo }) => demo) },
    steps: lives.reduce((sum, { completed }) => sum + completed, 0),
    latest: shown.map((person) => summary(person, whole.get(person.id), at, paused)),
  };
}

// Trying the samples is not a beginning: what counts is a choice, a world or a piece of work of the admin's own.
async function hasBegun(store, steps) {
  if (steps) return true;
  const [worlds, reports] = await Promise.all([
    store.count('worlds', { demo: false, status: { ne: 'draft' } }), store.count('tasks', { kind: 'assignment', status: 'done' }),
  ]);
  return worlds + reports > 0;
}

export async function home(ctx) {
  const { store } = ctx;
  const { paused } = await readAeonState(store);
  const [{ steps, ...residents }, attention, recent, connected, parallelism] = await Promise.all([
    residentsNow(ctx, paused), listAttention(store), latestBesides(store, OWN_TIME, ENTRIES), store.count('keys', { last_seen: { gt: '' } }), districtLimit(store),
  ]);
  return { begun: await hasBegun(store, steps), connected: connected > 0, paused, parallelism, residents, attention, recent: recent.filter(isStillHere) };
}
