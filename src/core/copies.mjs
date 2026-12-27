// The copies an AEON on somebody's own computer keeps of its data, and taking the data back from one of them.
// ctx.copies comes from the program that runs there, see scripts/copies.mjs. An AEON at a public address has none: its
// database can be set back by itself, see docs/deploy.md.
import { raiseAlert } from './alerts.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { clearPrompts } from './life-hold.mjs';
import { groupOf } from './life-scope.mjs';
import { ADMIN } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';
import { SAVED } from '../store/schema.mjs';

export const requireCopies = ({ copies }) => {
  if (!copies) throw new AeonError('no_copies');
  return copies;
};

export function listCopies({ copies }) {
  if (!copies) return { automatic: false, copies: [] };
  return { automatic: true, folder: copies.directory, kept: copies.kept, copies: copies.list().map(({ stamp: _, ...copy }) => copy) };
}

export async function makeCopy(ctx) {
  await requireCopies(ctx).make(ctx.store, 'by-hand');
  return listCopies(ctx);
}

// For the program that runs AEON, to call now and then. When it fails the person is told, and the next call tries again.
export async function keepDailyCopy(ctx) {
  try {
    if (await ctx.copies.isDue(ctx.store)) await ctx.copies.make(ctx.store, 'daily');
  } catch (error) {
    console.error(error);
    const kind = error.code === 'data_damaged' ? { rule: 'data_damaged', severity: 'critical' } : { rule: 'copy_failed', severity: 'warn' };
    await transact(ctx, (tx) => raiseAlert(tx, { ...kind, summary: error instanceof AeonError ? error.zh : '今天的自動備份沒有存成。', detail: { folder: ctx.copies.directory } }));
  }
}

// The keys that would open nothing with this other data, because the world or the residents they are for are not in it.
export async function keysToNowhere(store, other) {
  const [worlds, residents] = await Promise.all(['worlds', 'residents'].map(async (table) => new Set((await other.list(table, { columns: ['id'] })).map(({ id }) => id))));
  const isLost = (key) => {
      // A local copy can predate the clock, the last reservation, or a stop.
      if (key.id.startsWith('timed_')) return true;
    const people = groupOf(key) ?? [key.resident_id].filter(Boolean);
    return (key.world_id && !worlds.has(key.world_id)) || (people.length > 0 && !people.some((id) => residents.has(id)));
  };
  return (await store.list('keys', { where: { revoked_at: null } })).filter(isLost);
}

// Every other key stays the way it is now, revoked or not, whatever it was when the copy was made.
async function closeKeysToNowhere(tx, copy) {
  const lost = await keysToNowhere(tx.store, copy.store);
  for (const { id } of lost) tx.update('keys', { id, revoked_at: null }, { revoked_at: tx.at });
  return lost.length;
}

async function withCopy(ctx, name, use) {
  const chosen = mustFind(requireCopies(ctx).list().find((copy) => copy.name === name), 'copy');
  const copy = await ctx.copies.open(name);
  try {
    return await use(copy, chosen);
  } finally {
    copy.close();
  }
}

// The newest entry of the activity log, in any world. Whatever somebody would miss after going back has left one, so with
// it they can say which state they were told about.
export const newestEntry = async ({ store }) => (await store.list('events', { order: '-rowid', limit: 1, columns: ['hash'] }))[0]?.hash ?? null;

async function requireUnchanged(ctx, seen) {
  if (seen && await newestEntry(ctx) !== seen) throw new AeonError('data_moved_on');
}

// `own` names settings that belong to this place and not to its contents, as in backup.mjs. seen: see restoreCopy().
async function takeOver(ctx, copy, chosen, { own = [], seen } = {}) {
  const [newest] = await copy.store.list('events', { where: { world_id: AEON_LOG }, order: '-seq', limit: 1 });
  await transact(ctx, async (tx) => {
    // A connection or an entry that is added while this is worked out makes it start over.
    const now = await tx.store.get('changes', { id: 'aeon' });
    if (now) tx.require('changes', now);
    await requireUnchanged(tx, seen);
    tx.takeFrom(copy.file, SAVED.map((table) => (table === 'settings' ? { table, where: { key: { nin: own } } } : { table })));
    tx.replaceLog(AEON_LOG, newest);
    clearPrompts(tx);
    const closed = await closeKeysToNowhere(tx, copy);
    tx.event(AEON_LOG, { kind: 'copy_restored', actor: ADMIN, data: { made_at: chosen.made_at, reason: chosen.reason, counts: { residents: chosen.residents, worlds: chosen.worlds }, keys_closed: closed } });
  });
}

// seen: from the answer of a trial. When anything has happened since, nobody knows what they agree to, and nothing is done.
export async function restoreCopy(ctx, name, options) {
  await withCopy(ctx, name, async (copy, chosen) => {
    await requireUnchanged(ctx, options?.seen); // Before a copy is made that takes the place of an older one.
    await ctx.copies.make(ctx.store, 'before-replace');
    await takeOver(ctx, copy, chosen, options);
  });
  return listCopies(ctx);
}

// The same, into another place, for trial.mjs.
export const fillFromCopy = (ctx, there, name, options) => withCopy(ctx, name, (copy, chosen) => takeOver(there, copy, chosen, options));
