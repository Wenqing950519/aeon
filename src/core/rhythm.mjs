// Whether a connection keeps coming by itself to work. An AI in a conversation works only while somebody talks to it, so
// having been heard from promises nothing, and a program that comes back may only want to know how things are. One that
// does the work shows it: it has asked for some, and with nothing in hand it comes back always after the same while.
//
// keys.pauses: null before it asks for work the first time, then the seconds between its last visits. OFFERED at the end
// means that it was told of work on its last visit and has not asked for it yet. Whoever leaves it at that and comes back
// only to look again begins from null.
import { isLifeKey } from './keys.mjs';
import { isoTime, transact } from './tx.mjs';

// Seconds. Whoever is quicker is at work, and nobody waits for whoever is slower.
const SHORTEST = 30;
const LONGEST = 3700;
const TIMES = 3;
const EVEN = 1.2; // How much the longest pause may be longer than the shortest one.
const LATE = 1.5;
const OFFERED = '?';

const isAtWork = async (store, key, at) => await (isLifeKey(key)
  ? store.count('lives', { owner: key.id, lease_until: { gt: at } })
  : store.count('tasks', { claimed_by: key.id, status: 'claimed' })) > 0;

const listOf = (pauses) => pauses?.replace(OFFERED, '').split(',').filter(Boolean).map(Number) ?? [];

function afterVisit(before, { pause, isBack, asks, offered }) {
  if (before === null) return asks ? '' : null;
  const wasOffered = before.endsWith(OFFERED);
  if (asks && wasOffered) return before.replace(OFFERED, '');
  if (!isBack) return before;
  if (wasOffered) return null;
  return [...listOf(before), pause].slice(-TIMES).join(',') + (offered ? OFFERED : '');
}

// Whenever a connection asks for work, or how things are. asks: whether it would have taken something. offered: whether
// it was told that there is something to take. key.seen_before: when it was heard from the last time before.
export async function noteVisit(ctx, key, { asks = false, offered = false }) {
  const pause = Math.round((ctx.now() - Date.parse(key.seen_before)) / 1000);
  const isBack = pause >= SHORTEST && !await isAtWork(ctx.store, key, isoTime(ctx.now()));
  const pauses = afterVisit(key.pauses, { pause, isBack, asks, offered });
  if (pauses !== key.pauses) await transact(ctx, (tx) => tx.update('keys', { id: key.id }, { pauses }));
}

// Seconds between its visits, or null when it does not come by itself, or not any more.
export function comesEvery({ pauses, last_seen: seen }, now) {
  const known = listOf(pauses);
  const longest = Math.max(...known);
  if (known.length < TIMES || longest > LONGEST || longest > Math.min(...known) * EVEN) return null;
  return now <= Date.parse(seen) + longest * LATE * 1000 ? longest : null;
}
