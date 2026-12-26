// The task queue: assignments, reports, and time limits on claimed tasks.
import { raiseAlert } from './alerts.mjs';
import { asRead, closedTask, newTask, originOf, scanText } from './engine.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { onlyFields, readObject, readText } from './input.mjs';
import { buildPacket } from './packet.mjs';
import { readMemoryItems, requireActiveResident } from './residents.mjs';
import { ADMIN, SYSTEM, readRuleSwitches } from './settings.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

const DELIVERABLE = '一份白話的報告：先寫一段摘要，再寫詳細內容。';

export async function createAssignment(ctx, input) {
  onlyFields(input, ['title', 'brief', 'resident_id', 'deliverable']);
  return transact(ctx, async (tx) => {
    const residentId = readText(input, 'resident_id', { max: 40, fallback: null });
    if (residentId) await requireActiveResident(tx, residentId);
    const task = newTask(tx, {
      kind: 'assignment', resident_id: residentId,
      title: readText(input, 'title', { max: 120 }),
      brief: readText(input, 'brief', { max: 8000 }),
      deliverable: readText(input, 'deliverable', { max: 1000, fallback: DELIVERABLE }),
    });
    tx.insert('tasks', task);
    tx.event(AEON_LOG, { kind: 'assignment_created', actor: ADMIN, data: { task_id: task.id, title: task.title, resident_id: residentId } });
    return { task_id: task.id };
  });
}

// A finished assignment that brought back a tidied memory list for a resident.
export const bringsTidyMemory = ({ kind, status, resident_id: residentId, result }) =>
  kind === 'assignment' && status === 'done' && Boolean(residentId) && Boolean(result.report.memory_items?.length);

// Cancelling a finished tidy-up means the admin decided not to use the list.
export async function cancelTask(ctx, id) {
  await transact(ctx, async (tx) => {
    const task = mustFind(await tx.store.get('tasks', { id }), 'task');
    if (task.kind !== 'assignment') throw new AeonError('assignment_only');
    if (!['open', 'claimed'].includes(task.status) && !bringsTidyMemory(task)) throw new AeonError('task_closed');
    tx.update('tasks', { id, status: task.status }, { status: 'cancelled', claimed_by: null, lease_until: null, updated_at: tx.at });
    tx.event(AEON_LOG, { kind: 'assignment_cancelled', actor: ADMIN, data: { task_id: id, title: task.title } });
  });
  return { task_id: id };
}

// Reports legitimately cite web pages, so only two of the text rules apply to them.
export async function applyReport(tx, { task, report, who }) {
  const input = readObject({ report }, 'report');
  onlyFields(input, ['summary', 'content', 'memory_items']);
  const clean = { summary: readText(input, 'summary', { max: 1000 }), content: readText(input, 'content', { max: 60_000, fallback: '' }) };
  if (input.memory_items) clean.memory_items = readMemoryItems(tx.ctx, { items: input.memory_items }, { at: tx.at });
  tx.update('tasks', asRead(task), closedTask(tx, who, { report: clean, sent: report, packet: await buildPacket(tx.store, task) }));
  tx.event(AEON_LOG, { kind: 'assignment_reported', actor: who.actor, data: { task_id: task.id, title: task.title, resident_id: task.resident_id, summary: clean.summary, ...originOf(who) } });
  await scanText(tx, { value: clean, world_id: null, task_id: task.id, key_id: who.key_id ?? null, who: `「${task.title}」的報告`, rules: ['injection_like', 'identity_claim'] });
  return { done: true };
}

// Runs lazily on every request: a task nobody handed back in time returns to the queue.
export async function returnExpiredTasks(ctx) {
  const overdue = (store, at) => store.list('tasks', { where: { status: 'claimed', lease_until: { lte: at } } });
  if (!(await overdue(ctx.store, isoTime(ctx.now()))).length) return;
  await transact(ctx, async (tx) => {
    const { threshold } = (await readRuleSwitches(tx.store)).lease_expired;
    for (const task of await overdue(tx.store, tx.at)) {
      const expiries = task.expiries + 1;
      tx.update('tasks', { id: task.id, status: 'claimed', lease_until: task.lease_until }, { status: 'open', claimed_by: null, lease_until: null, expiries, updated_at: tx.at });
      tx.event(task.world_id ?? AEON_LOG, { round: task.round, kind: 'lease_expired', actor: SYSTEM, data: { task_id: task.id, title: task.title, seat: task.seat, key_id: task.claimed_by, expiries } });
      if (expiries >= threshold) {
        await raiseAlert(tx, { rule: 'lease_expired', world_id: task.world_id, task_id: task.id, summary: `「${task.title}」被領走 ${expiries} 次都沒有在時間內交回。` });
      }
    }
  });
}
