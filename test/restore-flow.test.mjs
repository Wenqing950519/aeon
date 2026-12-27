// The same inputs as Settings, including the complete request bodies. A part never replaces live data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonical, startPrint } from '../src/core/canonical.mjs';
import { ConflictError } from '../src/store/schema.mjs';
import { createHandler } from '../src/http/handler.mjs';
import { ORIGIN, addResidents, openBase, reprint, runningWorld } from './helpers.mjs';

const endpoint = '/api/aeon/restore';
const preview = async (base, text, reserve = 0) => {
  const file = new Blob([text]);
  const limits = { largest: file.size + reserve, whole: 512, part: 4096, rows: 100 };
  const handle = createHandler({ ctx: base.ctx, isAdmin: () => true, limits });
  const send = async (path, body) => {
    const response = await handle(new Request(ORIGIN + path, { method: 'POST', headers: { origin: ORIGIN, 'x-aeon': '1' }, body }));
    return { status: response.status, ...await response.json() };
  };
  const first = await send(endpoint, JSON.stringify({ size: file.size }));
  if (reserve < 0) {
    assert.deepEqual([first.status, first.error?.code], [413, 'too_large']);
    return null;
  }
  assert.equal(first.status, 200);
  const path = endpoint + '/' + first.id;
  let now = first;
  let parts = 0;
  while (now.stage !== 'ready') {
    assert.ok(['read', 'clear', 'check'].includes(now.stage), JSON.stringify(now));
    const { from, take } = now;
    if (now.stage === 'read') {
      parts += 1;
      now = await send(path + '/part?from=' + from, file.slice(from, from + take));
    } else now = await send(path + '/next', '{}');
    assert.equal(now.status, 200);
  }
  assert.ok(parts > 1);
  return { now, next: () => send(path + '/next', '{}'), finish: (seen) => send(path + '/finish', JSON.stringify({ replace: true, seen })) };
};

async function sample(context) {
  const source = openBase(context);
  await runningWorld(source, 3, { template: 'harbor' });
  return (await source.handle(new Request(ORIGIN + '/api/aeon/export'))).text();
}

const names = async ({ store }) => (await store.list('residents')).map((row) => row.name);
const restored = async (base) => (await base.store.list('events', { where: { kind: 'backup_imported' } })).length;

test('a file over the single request limit is restored exactly once even at the file size boundary', async (context) => {
  const text = await sample(context);
  const base = openBase(context);
  for (const left of [-28, -27, -26, -1, 0, 1, 26, 27, 28]) {
    const attempt = await preview(base, text, left);
    if (!attempt) {
      assert.deepEqual(await names(base), []);
      continue;
    }
    const answer = await attempt.finish(attempt.now.seen);
    assert.ok(['tidy', 'done'].includes(answer.stage), JSON.stringify(answer));
    assert.equal((await attempt.finish(attempt.now.seen)).status, 200);
    assert.equal(await restored(base), 1);
    const { tables } = await base.must('GET', '/api/aeon/export');
    tables.events = tables.events.filter(({ kind }) => kind !== 'backup_imported');
    assert.deepEqual(tables, JSON.parse(text).tables);
  }
});

test('a stale confirmation cannot erase a resident added to an empty or occupied AEON, even during the exchange', async (context) => {
  const text = await sample(context);
  const base = openBase(context);
  const attempt = await preview(base, text);
  assert.deepEqual([attempt.now.replaces, attempt.now.present_counts.residents, attempt.now.seen], [false, 0, null]);
  await addResidents(base.ctx, 1, { name: '新來的居民' });
  assert.equal((await attempt.finish(attempt.now.seen)).error?.code, 'data_moved_on');
  const again = await attempt.next();
  assert.deepEqual([again.replaces, again.present_counts.residents], [true, 1]);
  const { commit } = base.store;
  base.store.commit = async (operations) => {
    if (operations.some(({ op }) => op === 'exchange')) {
      base.store.commit = commit;
      await addResidents(base.ctx, 1, { name: '最後一刻' });
    }
    return commit(operations);
  };
  assert.equal((await attempt.finish(again.seen)).error?.code, 'data_moved_on');
  assert.deepEqual(await names(base), ['新來的居民', '最後一刻']);
  assert.equal(await restored(base), 0);
  const final = await attempt.next();
  assert.equal(final.present_counts.residents, 2);
  assert.equal((await attempt.finish(final.seen)).status, 200);
  assert.equal(await restored(base), 1);
});

test('the original version 4 table order and fingerprint remain readable', async (context) => {
  const original = JSON.parse(await sample(context));
  const order = [
    'settings', 'eras', 'cast_profiles', 'blank_seats', 'residents', 'memory_versions', 'lessons', 'worlds', 'seats',
    'events', 'tasks', 'alerts', 'lives', 'life_actions', 'origins', 'snapshots', 'research_copies', 'pieces',
  ];
  const tables = Object.fromEntries(order.map((name) => [name, original.tables[name]]));
  const print = startPrint();
  for (const [table, rows] of Object.entries(tables)) await print.add([table, ...rows.map(canonical), ''].join('\n'));
  const backup = { ...original, format: 'aeon-backup-4', tables, fingerprint: await print.end() };
  const base = openBase(context);
  assert.equal((await base.must('POST', '/api/verify', backup)).ok, true);
  assert.equal((await base.must('POST', '/api/aeon/import', { backup })).imported.residents, 3);
  assert.deepEqual(await base.store.list('residents'), tables.residents);
});

test('a newly created connection must be shown before it is removed and a failed copy blocks replacement', async (context) => {
  const base = openBase(context);
  const attempt = await preview(base, await sample(context));
  await base.key({ type: 'all' }, '稍後才加入');
  assert.equal((await attempt.finish(attempt.now.seen)).error?.code, 'data_moved_on');
  const again = await attempt.next();
  assert.deepEqual(again.closes.map(({ label }) => label), ['稍後才加入']);
  context.mock.method(console, 'error', () => {});
  const tried = [];
  base.ctx.copies = {
    async make(store, reason) {
      tried.push(reason);
      throw new Error('failed to save the current data');
    },
  };
  assert.equal((await attempt.finish(again.seen)).status, 500);
  assert.deepEqual([tried, await base.store.count('keys'), await restored(base)], [['before-replace'], 1, 0]);
  assert.equal((await attempt.next()).stage, 'ready');
});

test('after clearing all demo residents and worlds the remaining activity still requires consent', async (context) => {
  const base = openBase(context);
  const backup = await base.must('GET', '/api/aeon/export');
  await base.must('POST', '/api/aeon/seed-demo', {});
  await base.must('POST', '/api/aeon/clear-demo', {});
  const events = await base.store.list('events');
  assert.ok(events.length);
  assert.deepEqual([await names(base), await base.store.count('worlds')], [[], 0]);
  assert.equal((await base.must('POST', '/api/verify', backup)).replaces, true);
  assert.equal((await base.admin('POST', '/api/aeon/import', { backup })).body.error?.code, 'aeon_not_empty');
  assert.deepEqual(await base.store.list('events'), events);
  const attempt = await preview(base, await sample(context));
  assert.deepEqual([attempt.now.replaces, attempt.now.newer], [true, events.length]);
});

test('an alert by itself needs consent while site-only settings are kept without replacing any data', async (context) => {
  const base = openBase(context);
  const backup = await base.must('GET', '/api/aeon/export');
  const setting = { key: 'admin_strangers', value: {} };
  await base.store.commit([{ op: 'insert', table: 'settings', row: setting }]);
  assert.equal((await base.must('POST', '/api/verify', backup)).replaces, false);
  const at = new Date(base.clock.now).toISOString();
  const notice = { id: 'alr_history', rule: 'copy_failed', severity: 'warn', summary: '昨天未存成', status: 'open', count: 1, detail: {}, created_at: at, last_at: at };
  await base.store.commit([{ op: 'insert', table: 'alerts', row: notice }]);
  assert.equal((await base.must('POST', '/api/verify', backup)).replaces, true);
  assert.equal((await base.admin('POST', '/api/aeon/import', { backup })).body.error?.code, 'aeon_not_empty');
  assert.equal(await base.store.count('alerts'), 1);
  await base.must('POST', '/api/aeon/import', { backup, replace: true });
  assert.deepEqual(await base.store.list('settings'), [setting]);
});

test('when contents change while the preview is counted its figures and version are refreshed together', async (context) => {
  const base = openBase(context);
  const { get } = base.store;
  base.store.get = async (table, where) => {
    const row = await get(table, where);
    if (table === 'changes' && where.id === 'contents') {
      base.store.get = get;
      await addResidents(base.ctx, 1, { name: '統計時才來的居民' });
    }
    return row;
  };
  const { now } = await preview(base, await sample(context));
  const { stamp } = await get('changes', { id: 'contents' });
  assert.deepEqual([now.replaces, now.newer, now.present_counts.residents, now.seen], [true, 1, 1, stamp]);
});

test('a task summary keeps the order of an original action but is rebuilt if its contents differ', async (context) => {
  const source = openBase(context);
  await runningWorld(source, 2, { template: 'harbor' });
  const key = await source.key();
  const { body: { task } } = await source.agent(key, 'next');
  const action = { quantity: 1, kind: 'buy' };
  assert.equal((await source.agent(key, 'act', { task_id: task.id, action })).status, 200);
  const text = await (await source.handle(new Request(ORIGIN + '/api/aeon/export'))).text();
  const base = openBase(context);
  const attempt = await preview(base, text);
  assert.equal((await attempt.finish(attempt.now.seen)).status, 200);
  const current = async () => (await base.store.get('tasks', { id: task.id })).outcome;
  assert.equal(await current(), JSON.stringify({ action }));
  const backup = JSON.parse(text);
  backup.tables.tasks.find(({ id }) => id === task.id).outcome = '{"action":{"kind":"pass"}}';
  await base.must('POST', '/api/aeon/import', { backup: await reprint(backup), replace: true });
  assert.deepEqual(JSON.parse(await current()), { action });
});

test('a failed database guard after swapping both sets of tables rolls the entire exchange back', async (context) => {
  const base = openBase(context);
  await addResidents(base.ctx, 1, { name: '原來的人' });
  const attempt = await preview(base, await sample(context));
  const { commit } = base.store;
  let attempted = false;
  base.store.commit = async (operations) => {
    if (!operations.some(({ op }) => op === 'exchange')) return commit(operations);
    attempted = true;
    base.store.commit = commit;
    const lateGuard = { op: 'require', table: 'events', where: { kind: 'backup_imported' }, count: 0 };
    await assert.rejects(commit([...operations, lateGuard]), ConflictError);
    assert.deepEqual([await names(base), await restored(base)], [['原來的人'], 0]);
    assert.equal((await attempt.next()).stage, 'ready');
    return commit(operations);
  };
  assert.equal((await attempt.finish(attempt.now.seen)).status, 200);
  assert.deepEqual([attempted, await restored(base)], [true, 1]);
});

test('if cleanup is interrupted after a successful whole-file restore the result stays successful and cleanup resumes', async (context) => {
  const base = openBase(context);
  await addResidents(base.ctx, 1);
  const backup = JSON.parse(await sample(context));
  const { commit } = base.store;
  let interrupted = false;
  context.mock.method(console, 'error', () => {});
  base.store.commit = async (operations) => {
    if (operations.some(({ op }) => op === 'drop')) {
      base.store.commit = commit;
      interrupted = true;
      throw new Error('cleanup interrupted');
    }
    return commit(operations);
  };
  const result = await base.admin('POST', '/api/aeon/import', { backup, replace: true });
  assert.deepEqual([interrupted, await restored(base), result.status, result.body.imported?.residents], [true, 1, 200, 3]);
  await base.must('GET', '/api/aeon/copies');
  assert.deepEqual(await base.store.leftovers(), []);
});
