// Trying a backup out: it is put back for real, into an empty database beside the copies that is gone afterwards. What is
// there now is only read. An AEON at a public address has no such place, see copies.mjs.
import { importAeon } from './backup.mjs';
import { fillFromCopy, keysToNowhere, newestEntry, requireCopies } from './copies.mjs';
import { contentsOf, countMissing, workingNow } from './backup-cost.mjs';

// What makes a backup useless, as an answer. Anything else went wrong with the trial and not with the backup.
const USELESS = ['invalid_backup', 'copy_damaged'];

const stampOf = async ({ store }) => (await store.get('changes', { id: 'aeon' }))?.stamp;

// What putting it back for good would cost. newer: the entries of the activity log that are not in it. closes: the
// connections that work now and would not work any more. untouched: nothing at all has changed here meanwhile. An AI may
// go on during a trial, and what it does stays.
async function tryOut(ctx, fill, endingKeys) {
  const before = await stampOf(ctx);
  let found;
  try {
    found = await requireCopies(ctx).tryOut(async ({ store }) => {
      await fill({ ...ctx, store, copies: null });
      const closes = workingNow(ctx, await endingKeys(store));
      return { ...await contentsOf(store, { own: 1 }), newer: await countMissing(ctx.store, store, { own: 1 }), closes };
    });
  } catch (error) {
    if (!USELESS.includes(error.code)) throw error;
    return { ok: false, reason: error.zh, untouched: await stampOf(ctx) === before };
  }
  return { ok: true, ...found, untouched: await stampOf(ctx) === before };
}

// No key is in a file, so none of the present ones outlives it.
export const tryFile = (ctx, backup, { own = [] } = {}) =>
  tryOut(ctx, (there) => importAeon(there, { backup, replace: false }, { own }), () => ctx.store.list('keys', { where: { revoked_at: null } }));

// seen: what the answer is about, for restoreCopy().
export async function tryCopy(ctx, name, options) {
  const seen = await newestEntry(ctx);
  return { ...await tryOut(ctx, (there) => fillFromCopy(ctx, there, name, options), (there) => keysToNowhere(ctx.store, there)), seen };
}
