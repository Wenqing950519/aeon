// What a backup holds, and what putting it back would cost: which entries of the activity log and which connections there
// are now and would not be there any more.
import { ORIGINALS } from './identity.mjs';
import { AEON_LOG, isoTime } from './tx.mjs';

// How many entries two logs share, of the first `most`. Every entry holds the fingerprint of the one before it, so they
// agree up to some entry and never again after it.
async function sharedEntries(stores, log, most) {
  let [same, different] = [0, most + 1];
  for (let seq = most; different - same > 1; seq = Math.floor((same + different) / 2)) {
    const [one, other] = await Promise.all(stores.map((store) => store.get('events', { world_id: log, seq })));
    if (one && other && one.hash === other.hash) same = seq;
    else different = seq;
  }
  return same;
}

// The entries of the activity log that are here and not in a backup. Told apart by their place in the log and not by the
// time: much can happen within one millisecond, and a clock can be set back. own: how many entries tell about having put
// the backup where it is looked at.
export async function countMissing(here, backup, { own = 0 } = {}) {
  const [present, saved] = await Promise.all([here, backup].map((store) => store.countBy('events', 'world_id')));
  if (own) saved.set(AEON_LOG, saved.get(AEON_LOG) - own);
  let missing = 0;
  for (const [log, entries] of present) missing += entries - await sharedEntries([here, backup], log, Math.min(entries, saved.get(log) ?? 0));
  return missing;
}

// Counted the way the home page counts, so the person can compare the two.
export async function contentsOf(store, { own = 0 } = {}) {
  const [residents, worlds, tasks, events, latest] = await Promise.all([
    store.count('residents', { id: ORIGINALS, status: 'active' }), store.count('worlds'), store.count('tasks'), store.count('events'),
    store.list('events', { order: '-rowid', limit: own + 1, columns: ['at'] }),
  ]);
  return { contents: { residents, worlds, tasks, events: events - own }, last_at: latest[own]?.at ?? null };
}

// The connections among these that work now, in the words a person knows them by.
export const workingNow = (ctx, keys) => keys.filter(({ revoked_at: revoked, expires_at: until }) => !revoked && until > isoTime(ctx.now())).map(({ id, label }) => ({ id, label }));
