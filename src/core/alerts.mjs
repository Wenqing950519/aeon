// Alerts: raising them, the automatic pauses they cause, and the admin's acknowledgement.
import { AeonError, mustFind } from './errors.mjs';
import { releaseLife } from './identity.mjs';
import { onlyFields, readList, readText } from './input.mjs';
import { rowsById } from './lookup.mjs';
import { newId } from './random.mjs';
import { RULES } from './rules.mjs';
import { ADMIN, SYSTEM, readAeonState, readOptions, readRuleSwitches, saveSetting } from './settings.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

// What a pause says when the administrator gave no reason.
export const NO_REASON = '管理員暫停';

const MOST_AT_ONCE = 200;
const RULE_BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));

// Claims go back to the queue, so nobody loses a lease to a pause.
function releaseClaims(tx, where) {
  tx.updateAny('tasks', { ...where, status: 'claimed' }, { status: 'open', claimed_by: null, lease_until: null, updated_at: tx.at });
}

export function pauseWorldNow(tx, world, actor, reason) {
  world.status = 'paused';
  world.pause_reason = reason || NO_REASON;
  tx.saveWorld(world);
  releaseClaims(tx, { world_id: world.id });
  tx.event(world.id, { round: world.round, kind: 'world_paused', actor, data: { reason: world.pause_reason, ...(!reason && { default_reason: true }) } });
}

export async function pauseAeonNow(tx, actor, reason) {
  await saveSetting(tx, 'aeon', { paused: true, reason, at: tx.at, by: actor.kind });
  releaseClaims(tx, {});
  releaseLife(tx, {});
  tx.event(AEON_LOG, { kind: 'aeon_paused', actor, data: { reason } });
}

async function pauseForCritical(tx, worldId, summary) {
  const world = await tx.world(worldId);
  const { pause_on_critical: enabled } = await readOptions(tx.store);
  if (enabled && world.status === 'running') pauseWorldNow(tx, world, SYSTEM, `嚴重警示：${summary}`);
}

// Rules outside the catalogue (ai_report, host_flag, text_cut) have no switch and pass their own severity.
// An open alert with the same rule, world, task and key counts up instead of repeating.
export async function raiseAlert(tx, { rule, severity, world_id = null, task_id = null, key_id = null, summary, detail = {} }) {
  const known = RULE_BY_ID.get(rule);
  if (known && !(await readRuleSwitches(tx.store))[rule].enabled) return null;
  const level = known?.severity ?? severity;
  const same = await tx.store.get('alerts', { rule, world_id, task_id, key_id, status: 'open' });
  const id = same?.id ?? newId(tx.ctx, 'alr');
  if (same) {
    tx.update('alerts', { id, count: same.count }, { count: same.count + 1, last_at: tx.at, detail });
  } else {
    tx.require('alerts', { rule, world_id, task_id, key_id, status: 'open' }, 0);
    tx.insert('alerts', { id, world_id, severity: level, rule, summary, detail, task_id, key_id, status: 'open', count: 1, created_at: tx.at, last_at: tx.at });
  }
  const round = world_id ? (await tx.world(world_id)).round : 0;
  tx.event(world_id ?? AEON_LOG, { round, kind: 'alert_raised', actor: SYSTEM, data: { alert_id: id, rule, severity: level, summary, task_id, key_id } });
  if (level === 'critical' && world_id) await pauseForCritical(tx, world_id, summary);
  return id;
}

// Resolves to how many of them were still waiting. The note goes with each one.
function closeAlerts(tx, alerts, note) {
  const waiting = alerts.filter(({ status }) => status === 'open');
  for (const { id, world_id: world, rule, severity, summary } of waiting) {
    tx.update('alerts', { id, status: 'open' }, { status: 'acked', ack_note: note, acked_at: tx.at });
    tx.event(world ?? AEON_LOG, { kind: 'alert_acked', actor: ADMIN, data: { alert_id: id, rule, severity, summary, note } });
  }
  return waiting.length;
}

const readNote = (input) => readText(input, 'note', { max: 500, fallback: '' });

export async function acknowledgeAlert(ctx, id, input) {
  const note = readNote(input);
  await transact(ctx, async (tx) => closeAlerts(tx, [mustFind(await tx.store.get('alerts', { id }), 'alert')], note));
  return { alert_id: id };
}

// Many at once, for the ones that stop nothing. A critical one needs a look of its own.
export function acknowledgeAlerts(ctx, input) {
  onlyFields(input, ['ids', 'note']);
  const note = readNote(input);
  const ids = [...new Set(readList(input, 'ids', { min: 1, max: MOST_AT_ONCE }))];
  return transact(ctx, async (tx) => {
    const alerts = await rowsById(tx.store, 'alerts', ids);
    const chosen = ids.map((id) => mustFind(alerts.get(id), 'alert'));
    if (chosen.some(({ status, severity }) => status === 'open' && severity === 'critical')) throw new AeonError('critical_alone');
    return { handled: closeAlerts(tx, chosen, note) };
  });
}

export const OPEN_CRITICAL = { status: 'open', severity: 'critical' };

export const openCriticals = (store, where = {}) => store.list('alerts', { where: { ...where, ...OPEN_CRITICAL } });

async function overdueCriticals(store, now) {
  const { auto_pause_minutes: limit } = await readOptions(store);
  return openCriticals(store, { created_at: { lte: isoTime(now - limit * 60_000) } });
}

// Runs lazily on every request: a critical alert nobody handled in time stops whole AEON.
export async function pauseWhenUnattended(ctx) {
  if ((await readAeonState(ctx.store)).paused) return;
  if (!(await overdueCriticals(ctx.store, ctx.now())).length) return;
  await transact(ctx, async (tx) => {
    const overdue = await overdueCriticals(tx.store, tx.now);
    if (!overdue.length || (await readAeonState(tx.store)).paused) return;
    tx.require('alerts', { id: overdue[0].id, status: 'open' });
    await pauseAeonNow(tx, SYSTEM, '嚴重警示逾時沒有人處理，紀元已自動暫停。');
  });
}
