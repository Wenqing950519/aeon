// AEON itself: its context object, the pause switch and settings.
import { OPEN_CRITICAL, openCriticals, pauseAeonNow } from './alerts.mjs';
import { AeonError } from './errors.mjs';
import { readText } from './input.mjs';
import { systemRandom } from './random.mjs';
import { ADMIN, readAeonState, readOptions, saveSetting } from './settings.mjs';
import { AEON_LOG, transact } from './tx.mjs';

// The clock and the random source are injected so that tests are deterministic.
export const createAeon = ({ store, now = Date.now, random = systemRandom }) => ({ store, now, random });

export async function describeAeon(ctx) {
  const { name, name_en: nameEn } = await readOptions(ctx.store);
  return { name, name_en: nameEn, ...(await readAeonState(ctx.store)) };
}

export async function pauseAeon(ctx, input) {
  const reason = readText(input, 'reason', { max: 200, fallback: '管理員暫停' });
  await transact(ctx, async (tx) => {
    if (!(await readAeonState(tx.store)).paused) await pauseAeonNow(tx, ADMIN, reason);
  });
  return { aeon: await describeAeon(ctx) };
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
  return { aeon: await describeAeon(ctx) };
}

export const showSettings = async (ctx) => ({ settings: await readOptions(ctx.store) });
