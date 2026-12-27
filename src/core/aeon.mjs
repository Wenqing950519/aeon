// AEON itself: its context object, the pause switch and settings.
import { NO_REASON, OPEN_CRITICAL, openCriticals, pauseAeonNow } from './alerts.mjs';
import { AeonError } from './errors.mjs';
import { readText } from './input.mjs';
import { systemRandom } from './random.mjs';
import { ADMIN, readAeonState, readOptions, saveSetting } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';

// The clock and the random source are injected so that tests are deterministic. copies: see copies.mjs.
export const createAeon = ({ store, now = Date.now, random = systemRandom, copies = null }) => ({ store, now, random, copies });

export async function describeAeon(ctx) {
  const { name, name_en: nameEn } = await readOptions(ctx.store);
  return { name, name_en: nameEn, ...(await readAeonState(ctx.store)) };
}

export async function pauseAeon(ctx, input) {
  const reason = readText(input, 'reason', { max: 200, fallback: NO_REASON });
  await transact(ctx, async (tx) => {
    if (!(await readAeonState(tx.store)).paused) await pauseAeonNow(tx, ADMIN, reason);
  });
  return { aeon: await describeAeon(ctx) };
}

// What still stands still, and how many critical alerts have to be dealt with first. One switch turned back on is easily
// taken for everything: a world that an alert stopped stays stopped until it is resumed itself.
export async function whatStands({ store }) {
  const [{ paused }, worlds, critical] = await Promise.all([
    readAeonState(store),
    store.list('worlds', { where: { status: 'paused' }, columns: ['id', 'name', 'pause_reason'], order: '-updated_at' }),
    store.countBy('alerts', 'world_id', OPEN_CRITICAL),
  ]);
  return {
    aeon_paused: paused,
    critical: [...critical.values()].reduce((sum, count) => sum + count, 0),
    worlds: worlds.map(({ id, name, pause_reason: reason }) => ({ id, name, reason, critical: critical.get(id) ?? 0 })),
  };
}

// Critical alerts must be acknowledged first; otherwise AEON would pause itself again.
export async function resumeAeon(ctx) {
  await transact(ctx, async (tx) => {
    if (!(await readAeonState(tx.store)).paused) return;
    if ((await openCriticals(tx.store)).length) throw new AeonError('unacked_critical');
    tx.require('alerts', OPEN_CRITICAL, 0);
    await saveSetting(tx, 'aeon', { paused: false, reason: null, at: tx.at, by: 'admin' });
    tx.event(AEON_LOG, { kind: 'aeon_resumed', actor: ADMIN });
  });
  return { aeon: await describeAeon(ctx), still: await whatStands(ctx) };
}

export const showSettings = async (ctx) => ({ settings: await readOptions(ctx.store) });
