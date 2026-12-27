// Alerts the way the pages list them: the ones that wait, the ones that were dealt with, and the last two weeks in numbers.
import { OPEN_CRITICAL } from './alerts.mjs';
import { HOUR, readGroups, rowsById } from './lookup.mjs';
import { isoTime } from './tx.mjs';

// The most serious first: AEON cannot resume while one of those waits.
export const LEVELS = ['critical', 'warn', 'info'];
const PAGE = 50;
const RECENT = 14 * 86_400_000;

// Whom an alert is about: the resident a key stands for when it reached too far, otherwise the
// resident whose task it was.
async function findResidents(store, alerts) {
  const tasks = await rowsById(store, 'tasks', alerts.map((alert) => alert.task_id), ['id', 'resident_id']);
  const keys = await rowsById(store, 'keys', alerts.map((alert) => alert.key_id), ['id', 'resident_id']);
  const about = ({ rule, task_id: task, key_id: key }) => {
    const ofKey = keys.get(key)?.resident_id ?? null;
    return rule === 'cross_seat_access' ? ofKey : tasks.get(task)?.resident_id ?? ofKey;
  };
  const residents = await rowsById(store, 'residents', alerts.map(about), ['id', 'name']);
  return (alert) => ({ resident_id: about(alert), resident_name: residents.get(about(alert))?.name ?? null });
}

// Whether AEON really stopped the world because of an alert. The world's own log says so.
async function findStops(store, alerts) {
  const worlds = new Set(alerts.filter(({ severity, world_id: id }) => severity === 'critical' && id).map(({ world_id: id }) => id));
  const pauses = worlds.size ? await store.list('events', { where: { world_id: { in: [...worlds] }, kind: 'world_paused' } }) : [];
  return ({ severity, world_id: id, summary, created_at: at }) => severity === 'critical'
    && pauses.some((event) => event.world_id === id && event.actor.kind === 'system' && event.at >= at && event.data.reason.endsWith(summary));
}

async function describeAlerts(store, alerts) {
  const [worlds, residentOf, isStop] = await Promise.all([
    rowsById(store, 'worlds', alerts.map(({ world_id: id }) => id), ['id', 'name', 'status']), findResidents(store, alerts), findStops(store, alerts),
  ]);
  return alerts.map((alert) => ({
    ...alert,
    ...residentOf(alert),
    world_name: worlds.get(alert.world_id)?.name ?? null,
    world_status: worlds.get(alert.world_id)?.status ?? null,
    stopped_world: isStop(alert),
  }));
}

// All levels in turn, the newest first in each.
export const WAITING = LEVELS.map((severity) => ({ status: 'open', severity }));

// Without a status: every alert, the newest first. Handled ones: the last to be handled first.
export async function listAlerts({ store }, status, { from = 0, limit = PAGE } = {}) {
  const groups = status === 'open' ? WAITING : [status ? { status } : {}];
  const { rows, ...place } = await readGroups(store, 'alerts', groups, { from, limit, order: status === 'acked' ? '-acked_at' : '-rowid' });
  return { alerts: await describeAlerts(store, rows), ...place };
}

export async function alertDetail({ store }, id) {
  const [alert] = await describeAlerts(store, [await store.get('alerts', { id })]);
  return { alert };
}

async function countRecent(ctx, severity) {
  const where = { severity, created_at: { gt: isoTime(ctx.now() - RECENT) } };
  const [hours, rules] = await Promise.all([ctx.store.countBy('alerts', 'created_at', where, { first: HOUR }), ctx.store.countBy('alerts', 'rule', where)]);
  return { severity, hours: Object.fromEntries(hours), rules: Object.fromEntries(rules) };
}

// The page of all alerts in one answer. urgent: how many critical ones wait, and since when the first of them does.
export async function alertBoard(ctx, from) {
  const { store } = ctx;
  const [open, acked, [oldest], count, recent] = await Promise.all([
    ...['open', 'acked'].map((status) => listAlerts(ctx, status, { from: from[status] })),
    store.list('alerts', { where: OPEN_CRITICAL, order: 'created_at', limit: 1, columns: ['created_at'] }),
    store.count('alerts', OPEN_CRITICAL),
    Promise.all(LEVELS.map((severity) => countRecent(ctx, severity))),
  ]);
  return { open, acked, urgent: { count, since: oldest?.created_at ?? null }, recent };
}
