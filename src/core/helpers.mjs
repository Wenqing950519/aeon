// Who could come for a piece of work: the connections whose permission reaches it. This is the one place that decides
// whether an AI comes without being asked, or whether a person has to call one or carry the work.
//   here     it works on something now, and goes on with what waits when that is done. Where all places are taken this
//            only holds for whoever has one of them: nobody makes room there by finishing something else
//   regular  it keeps coming by itself to work, always after the same while (rhythm.mjs)
//   recent   it was heard from within the last two minutes, which promises nothing
//   away     it was here before
//   new      it has never connected
import { isLifeKey, isSpent, keyCovers } from './keys.mjs';
import { canResume, groupOf, pendingChoices } from './life-scope.mjs';
import { districtCapacity, isWorldFull } from './parallelism.mjs';
import { comesEvery } from './rhythm.mjs';
import { isoTime } from './tx.mjs';

const RECENTLY = 2 * 60_000;
const NAMED = 3;
const COLUMNS = ['id', 'label', 'scope', 'world_id', 'resident_id', 'resident_ids', 'step_limit', 'steps_used', 'last_seen', 'pauses'];
const STATES = ['here', 'regular', 'recent', 'away', 'new'];
const COMING = ['here', 'regular'];

async function reaching(ctx, covers) {
  const where = { revoked_at: null, expires_at: { gt: isoTime(ctx.now()) } };
  const keys = (await ctx.store.list('keys', { where, order: '-rowid', columns: COLUMNS })).filter(covers);
  return keys.sort((a, b) => (b.last_seen ?? '').localeCompare(a.last_seen ?? ''));
}

function stateOf(key, now, isAtWork) {
  if (isAtWork) return 'here';
  if (!key.last_seen) return 'new';
  if (comesEvery(key, now)) return 'regular';
  return key.last_seen > isoTime(now - RECENTLY) ? 'recent' : 'away';
}

// last_seen, and every in minutes: only where a page needs them, so that an AI at work does not make every page look changed.
const describeOne = (key, state, now) => ({
  key_id: key.id, label: key.label, state,
  last_seen: state === 'away' ? key.last_seen : null,
  every: state === 'regular' ? Math.max(1, Math.round(comesEvery(key, now) / 60)) : null,
});

// named: whoever comes first, then whoever was here last. comes: whether one of them comes without being asked.
// full: as many AIs as may work at the same time do so now, so whoever is next waits until one of them is done.
function describe(ctx, keys, working, isFull) {
  const now = ctx.now();
  const helpers = keys.map((key) => describeOne(key, stateOf(key, now, working.has(key.id)), now));
  const named = STATES.flatMap((state) => helpers.filter((helper) => helper.state === state)).slice(0, NAMED);
  return { total: helpers.length, comes: COMING.includes(named[0]?.state), full: isFull, named };
}

// tasks: what waits, each with kind, world_id and resident_id. Null when nothing waits that anybody could take.
export async function helpersFor(ctx, tasks) {
  if (!tasks.length) return null;
  const { store } = ctx;
  const [worlds, taken] = await Promise.all([
    store.list('worlds', { where: { id: { in: [...new Set(tasks.map((task) => task.world_id).filter(Boolean))] } }, columns: ['id', 'status', 'limits'] }),
    store.list('tasks', { where: { status: 'claimed' }, columns: ['claimed_by', 'world_id'] }),
  ]);
  const byId = new Map(worlds.map((world) => [world.id, world]));
  const running = tasks.filter(({ world_id: id }) => !id || byId.get(id).status === 'running');
  if (!running.length) return null;
  const free = running.filter(({ world_id: id }) => !id || !isWorldFull(byId.get(id), taken.filter((task) => task.world_id === id).length));
  const wanted = free.length ? free : running;
  const keys = await reaching(ctx, (key) => wanted.some((task) => keyCovers(key, task)));
  const makesRoom = (key, { world_id: id }) => free.length > 0 || wanted.some((task) => task.world_id === id && keyCovers(key, task));
  const working = keys.filter((key) => taken.some((task) => task.claimed_by === key.id && makesRoom(key, task)));
  return describe(ctx, keys, new Set(working.map(({ id }) => id)), !free.length);
}

const reaches = (key, id) => (key.resident_ids ? groupOf(key).includes(id) : !key.resident_id || key.resident_id === id);

// The same for daily life, in two halves, so that a page can read the connections together with everything else it needs.
export const lifeKeys = (ctx) => reaching(ctx, isLifeKey);

// A connection needs no steps of its own to finish a choice but must still be able to read what was chosen.
export async function helpersAmong(ctx, keys, people, { lives, isFull }) {
  const at = isoTime(ctx.now());
  const owners = lives.filter(({ lease_until: until }) => until > at).map(({ owner }) => owner);
  const pending = await pendingChoices(ctx.store, people.map(({ life }) => life));
  const canHelp = (key) => people.some(({ id, life }) => {
    if (!reaches(key, id)) return false;
    if (!life?.pending_id) return !isSpent(key);
    const decision = pending.get(id);
    const active = life.owner === key.id && life.lease_until > at;
    const capabilities = active ? life.session.capabilities : key.scope === 'life_web' ? ['web'] : [];
    return decision && canResume(life, capabilities, decision);
  });
  return describe(ctx, keys.filter(canHelp), new Set(owners), isFull);
}

export async function helpersForLife(ctx, person) {
  const at = isoTime(ctx.now());
  const held = { where: { lease_until: { gt: at } }, columns: ['owner', 'lease_until'] };
  const [keys, lives, { slots }] = await Promise.all([lifeKeys(ctx), ctx.store.list('lives', held), districtCapacity(ctx.store, at)]);
  return helpersAmong(ctx, keys, [person], { lives, isFull: !slots });
}
