// The page of all alerts: nothing that waits is ever out of reach, whatever came after it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimAll, openAlerts, openBase, runningWorld } from './helpers.mjs';

const alert = (base, index, extra) => {
  const at = new Date(base.ctx.now() - index * 60_000).toISOString();
  return { op: 'insert', table: 'alerts', row: { id: `alr_${index}`, severity: 'warn', rule: 'ai_report', summary: `第 ${index} 則`, detail: {}, status: 'open', count: 1, created_at: at, last_at: at, ...extra } };
};
const handled = (base, count) => Array.from({ length: count }, (_, index) => alert(base, index, { status: 'acked', ack_note: '看過了', acked_at: new Date(base.ctx.now() - index * 60_000).toISOString() }));

// A resident's key reaches for somebody else's task: AEON pauses the world and reports it as critical.
async function reachTooFar(base) {
  const { id, residents } = await runningWorld(base, 2, { template: 'harbor' });
  const [one, two] = await claimAll(base, residents, id);
  await base.agent(one.key, 'release', { task_id: two.taskId });
  return id;
}

test('a critical alert stays in reach however many others came after it', async (context) => {
  const base = openBase(context);
  await reachTooFar(base);
  await base.must('POST', '/api/aeon/pause', { reason: '先看看' });
  await base.store.commit([...handled(base, 520), ...Array.from({ length: 70 }, (_, index) => alert(base, 1000 + index))]);
  const { open, acked, urgent } = await base.must('GET', '/api/alerts/board');
  assert.deepEqual([open.alerts[0].severity, open.alerts.length, open.total, acked.alerts.length, acked.total], ['critical', 50, 71, 50, 520]);
  assert.deepEqual([urgent.count, urgent.since], [1, open.alerts[0].created_at]);
  const { attention } = await base.must('GET', '/api/home');
  assert.equal(attention.items[0].target_id, open.alerts[0].id, 'the lab names it too');
  // The 71 alerts and the paused world: more than the lab lists, and still counted beside every page.
  assert.deepEqual([attention.items.length, attention.total, (await base.must('GET', '/api/overview')).needs_you], [50, 72, 72]);
  await base.must('POST', `/api/alerts/${open.alerts[0].id}/ack`, {});
  assert.equal((await base.must('POST', '/api/aeon/resume', {})).aeon.paused, false);
});

test('pages go through every level in turn, and past the end the last page is shown', async (context) => {
  const base = openBase(context);
  await base.store.commit(['info', 'critical', 'warn'].flatMap((severity, group) => Array.from({ length: 30 }, (_, index) => alert(base, group * 100 + index, { severity }))));
  const page = async (from) => (await base.must('GET', `/api/alerts?status=open&limit=40&from=${from}`));
  const [first, second, third] = [await page(0), await page(40), await page(80)];
  const levels = ({ alerts }) => alerts.map(({ severity }) => severity);
  assert.deepEqual(levels(first), [...Array(30).fill('critical'), ...Array(10).fill('warn')]);
  assert.deepEqual(levels(second), [...Array(20).fill('warn'), ...Array(20).fill('info')]);
  assert.deepEqual([levels(third), third.total], [Array(10).fill('info'), 90]);
  assert.equal(new Set([first, second, third].flatMap(({ alerts }) => alerts.map(({ id }) => id))).size, 90, 'each of them once');
  assert.deepEqual(await page(4000), third);
});

test('the last two weeks are counted from all alerts, not from the ones on the page', async (context) => {
  const base = openBase(context);
  const daysAgo = (days) => new Date(base.ctx.now() - days * 86_400_000).toISOString();
  await base.store.commit([
    ...handled(base, 300),
    alert(base, 900, { rule: 'rate', created_at: daysAgo(3) }), alert(base, 901, { rule: 'limit_reached', severity: 'info', created_at: daysAgo(13) }),
    alert(base, 902, { rule: 'rate', created_at: daysAgo(20) }),
  ]);
  const { recent } = await base.must('GET', '/api/alerts/board');
  const sum = (hours) => Object.values(hours).reduce((total, count) => total + count, 0);
  assert.deepEqual(Object.fromEntries(recent.map(({ severity, hours }) => [severity, sum(hours)])), { critical: 0, warn: 301, info: 1 });
  assert.deepEqual(recent.map(({ rules }) => rules), [{}, { ai_report: 300, rate: 1 }, { limit_reached: 1 }]);
  assert.equal(recent[2].hours[daysAgo(13).slice(0, 13)], 1);
});

test('an alert says where it was and whether AEON stopped that world because of it', async (context) => {
  const base = openBase(context);
  const id = await reachTooFar(base);
  const [paused] = (await base.must('GET', '/api/alerts')).alerts;
  assert.deepEqual([paused.world_id, paused.world_name, paused.world_status, paused.stopped_world], [id, '測試世界', 'paused', true]);
  await base.must('POST', `/api/alerts/${paused.id}/ack`, {});
  await base.must('POST', `/api/worlds/${id}/resume`, {});
  await base.must('POST', '/api/aeon/settings', { pause_on_critical: false });
  await reachTooFar(base);
  const { alerts: [other, before] } = await base.must('GET', '/api/alerts');
  assert.deepEqual([other.stopped_world, before.stopped_world, before.world_status], [false, true, 'running']);
});

test('several ordinary alerts are handled at once, critical ones never', async (context) => {
  const base = openBase(context);
  await reachTooFar(base);
  await base.store.commit([1, 2, 3].map((index) => alert(base, index)));
  const [critical] = await openAlerts(base, 'cross_seat_access');
  const refused = await base.admin('POST', '/api/alerts/ack', { ids: ['alr_1', critical.id], note: '都看過了' });
  assert.deepEqual([refused.status, refused.body.error.code], [422, 'critical_alone']);
  assert.equal((await base.must('GET', '/api/alerts?status=open')).total, 4, 'nothing is handled when one of them may not be');
  assert.deepEqual(await base.must('POST', '/api/alerts/ack', { ids: ['alr_1', 'alr_2'], note: '都看過了' }), { handled: 2 });
  assert.deepEqual(await base.must('POST', '/api/alerts/ack', { ids: ['alr_2', 'alr_3'] }), { handled: 1 });
  const { events } = await base.must('GET', '/api/aeon/events?kind=alert_acked');
  assert.deepEqual(events.map(({ data }) => [data.alert_id, data.note]), [['alr_1', '都看過了'], ['alr_2', '都看過了'], ['alr_3', '']]);
  for (const ids of [[], ['alr_none'], 'alr_1', Array(201).fill('alr_1')]) assert.ok((await base.admin('POST', '/api/alerts/ack', { ids })).status >= 400);
});
