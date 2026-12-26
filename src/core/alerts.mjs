// Alerts: raising them, the automatic pauses they cause, and the admin's acknowledgement.
import { mustFind } from './errors.mjs';
import { readText } from './input.mjs';
import { newId } from './random.mjs';
import { RULES } from './rules.mjs';
import { ADMIN, SYSTEM, readAeonState, readOptions, readRuleSwitches, saveSetting } from './settings.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

const RULE_BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));

// Claims go back to the queue, so nobody loses a lease to a pause.
function releaseClaims(tx, where) {
  tx.updateAny('tasks', { ...where, status: 'claimed' }, { status: 'open', claimed_by: null, lease_until: null, updated_at: tx.at });
}

export function pauseWorldNow(tx, world, actor, reason) {
  world.status = 'paused';
  world.pause_reason = reason;
  tx.saveWorld(world);
  releaseClaims(tx, { world_id: world.id });
  tx.event(world.id, { round: world.round, kind: 'world_paused', actor, data: { reason } });
}

export async function pauseAeonNow(tx, actor, reason) {
  await saveSetting(tx, 'aeon', { paused: true, reason, at: tx.at, by: actor.kind });
  releaseClaims(tx, {});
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

// Whom an alert is about: the resident a key stands for when it reached too far, otherwise the
// resident whose task it was.
async function withResidents(store, alerts) {
  const column = async (table, ids, name) => {
    const wanted = [...new Set(ids.filter(Boolean))];
    const rows = wanted.length ? await store.list(table, { where: { id: { in: wanted } }, columns: ['id', name] }) : [];
    return new Map(rows.map((row) => [row.id, row[name]]));
  };
  const ofTask = await column('tasks', alerts.map((alert) => alert.task_id), 'resident_id');
  const ofKey = await column('keys', alerts.map((alert) => alert.key_id), 'resident_id');
  const about = ({ rule, task_id: task, key_id: key }) => (rule === 'cross_seat_access' ? ofKey.get(key) : ofTask.get(task) ?? ofKey.get(key)) ?? null;
  const names = await column('residents', alerts.map(about), 'name');
  return alerts.map((alert) => ({ ...alert, resident_id: about(alert), resident_name: names.get(about(alert)) ?? null }));
}

export async function listAlerts(ctx, status) {
  return { alerts: await withResidents(ctx.store, await ctx.store.list('alerts', { where: status ? { status } : {}, order: '-rowid', limit: 500 })) };
}

export async function acknowledgeAlert(ctx, id, input) {
  const note = readText(input, 'note', { max: 500, fallback: '' });
  await transact(ctx, async (tx) => {
    const alert = mustFind(await tx.store.get('alerts', { id }), 'alert');
    if (alert.status === 'acked') return;
    tx.update('alerts', { id, status: 'open' }, { status: 'acked', ack_note: note, acked_at: tx.at });
    tx.event(alert.world_id ?? AEON_LOG, { kind: 'alert_acked', actor: ADMIN, data: { alert_id: id, rule: alert.rule, severity: alert.severity, summary: alert.summary, note } });
  });
  const [alert] = await withResidents(ctx.store, [await ctx.store.get('alerts', { id })]);
  return { alert };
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
