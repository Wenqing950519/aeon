// Backups: what a restore may never do, whatever goes wrong halfway.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { whyNotBack } from '../public/js/pages/backup-size.mjs';
import { sha256, startPrint } from '../src/core/canonical.mjs';
import { isPerson } from '../src/core/identity.mjs';
import { brokenEvent } from '../src/core/record.mjs';
import { ADMIN } from '../src/core/settings.mjs';
import { AEON_LOG, transact } from '../src/core/tx.mjs';
import { ONLINE } from '../src/core/restore.mjs';
import { addResidents, clientOf, exportFile, openBase, reprint, runningWorld } from './helpers.mjs';

const restore = (base, backup, extra) => base.admin('POST', '/api/aeon/import', { backup, ...extra });
const namesIn = async (base) => (await base.store.list('residents')).map(({ name }) => name);

test('a restore and its entry in the activity log are one step: all of it or nothing', async (context) => {
  const source = openBase(context);
  await runningWorld(source, 1, { template: 'harbor' });
  const backup = await source.must('GET', '/api/aeon/export');

  const base = openBase(context);
  await addResidents(base.ctx, 3);
  const before = await namesIn(base);
  const { commit } = base.store;
  const steps = [];
  base.store.commit = async (operations) => {
    const [isExchange, isEntry] = [operations.some(({ op }) => op === 'exchange'), operations.some(({ row }) => row?.kind === 'backup_imported')];
    if (isExchange || isEntry) {
      steps.push([isExchange, isEntry]);
      throw new Error('the disk is full');
    }
    return commit(operations);
  };
  context.mock.method(console, 'error', () => {});
  assert.equal((await restore(base, backup, { replace: true })).status, 500);
  assert.deepEqual([steps, await namesIn(base)], [[[true, true]], before], 'nothing was replaced');

  base.store.commit = commit;
  assert.equal((await restore(base, backup, { replace: true })).status, 200);
  const log = await base.store.list('events', { where: { world_id: '_aeon' }, order: 'seq' });
  assert.deepEqual([await brokenEvent(log), log.at(-1).kind, log.at(-1).data.counts.residents], [null, 'backup_imported', 1]);
});

test('only an AEON nobody has used yet is replaced without being asked', async (context) => {
  const backup = await openBase(context).must('GET', '/api/aeon/export');
  const used = {
    key: (base) => base.key(),
    pause: (base) => base.must('POST', '/api/aeon/pause', {}),
    settings: (base) => base.must('POST', '/api/aeon/settings', { name: '小港' }),
    resident: (base) => addResidents(base.ctx, 1),
  };
  const replaces = async (base) => (await base.must('POST', '/api/verify', backup)).replaces;
  for (const [what, use] of Object.entries(used)) {
    const base = openBase(context);
    await use(base);
    assert.equal(await replaces(base), true, `${what}: the check already says so`);
    assert.equal((await restore(base, backup)).body.error?.code, 'aeon_not_empty', what);
    assert.equal((await restore(base, backup, { replace: true })).status, 200, what);
  }
  const empty = openBase(context);
  assert.equal(await replaces(empty), false);
  assert.equal((await restore(empty, backup)).status, 200);
});

test('a backup file can be checked without touching anything', async (context) => {
  const source = openBase(context);
  await runningWorld(source, 2, { template: 'harbor' });
  const backup = await source.must('GET', '/api/aeon/export');
  const base = openBase(context);
  await addResidents(base.ctx, 1, { name: '原本的居民' });
  const check = (file) => base.must('POST', '/api/verify', file);

  const good = await check(backup);
  assert.deepEqual([good.kind, good.ok, good.exported_at, good.contents.residents, good.contents.worlds], ['backup', true, backup.exported_at, 2, 1]);
  assert.match(good.summary, /可以還原/);
  const changed = structuredClone(backup);
  changed.tables.residents[0].name = '別人';
  assert.deepEqual([(await check(changed)).ok, (await check(changed)).summary], [false, '備份檔無法使用：檔案在匯出後被改過。']);
  const { residents } = backup.tables;
  const tables = { ...backup.tables, residents: residents.slice(1) };
  assert.equal((await check(await reprint({ ...backup, tables }))).ok, false);
  assert.equal((await check({ ...backup, tables: { residents } })).ok, false);
  assert.deepEqual(await namesIn(base), ['原本的居民']);
  assert.equal((await base.must('POST', '/api/verify', await source.must('GET', `/api/worlds/${backup.tables.worlds[0].id}/export`))).kind, 'record');
});

test('the id of a resident from a file is safe in a command', () => {
  const ids = ['res_abcdefgh2k', 'copy_abcdefgh2k', 'res_x; calc.exe #', 'res_$(calc)', 'res_x\ncalc', 'res_', null];
  assert.deepEqual(ids.filter(isPerson), ids.slice(0, 2));
});

test('a backup whose activity log does not hold together is refused, although its fingerprint is right', async (context) => {
  const source = openBase(context);
  await addResidents(source.ctx, 3);
  const backup = await source.must('GET', '/api/aeon/export');
  const base = openBase(context);
  const changes = {
    'one entry was taken out': (events) => events.splice(1, 1),
    'two entries changed places': ([first, second]) => { [first.seq, second.seq] = [second.seq, first.seq]; },
    'one entry says something else': ([first]) => { first.data.name = '別人'; },
  };
  for (const [what, change] of Object.entries(changes)) {
    const file = structuredClone(backup);
    change(file.tables.events);
    const { body } = await restore(base, await reprint(file));
    assert.match(body.error?.message ?? 'it was accepted', /活動紀錄前後接不起來/, what);
  }
  assert.deepEqual(await namesIn(base), []);
});

test('work that an AI held when the backup was made waits for anybody again', async (context) => {
  const source = openBase(context);
  const { id } = await runningWorld(source, 1, { template: 'harbor' });
  await source.agent(await source.key(), 'next');
  const base = openBase(context);
  assert.equal((await restore(base, await source.must('GET', '/api/aeon/export'))).status, 200);
  const { tasks: [task] } = await base.must('GET', `/api/worlds/${id}`);
  assert.deepEqual([task.status, task.held_by, task.lease_until], ['open', null, null], 'no AI and no deadline beside it');
  assert.equal((await base.agent(await base.key(), 'next')).body.task.id, task.id);
});

test('a large AEON is read a little at a time, and a change in between breaks the file off', async (context) => {
  const base = openBase(context);
  await addResidents(base.ctx, 1);
  // Long entries at the very beginning, before anything is known about their length, and again after many short ones.
  const lengthAt = (number) => (number < 1200 || number >= 2800 ? 5000 : 5);
  await transact(base.ctx, (tx) => { for (let number = 0; number < 3000; number += 1) tx.event(AEON_LOG, { kind: 'settings_changed', actor: ADMIN, data: { note: `${number}${'x'.repeat(lengthAt(number))}` } }); });
  const { readAll } = base.store;
  const sizes = [];
  let disturbed = 0;
  let visits = [];
  base.store.readAll = async (queries) => {
    const answers = await readAll(queries);
    sizes.push(JSON.stringify(answers).length);
    if (sizes.length === disturbed) await addResidents(base.ctx, 1);
    await visits.shift()?.();
    return answers;
  };
  const backup = await base.must('GET', '/api/aeon/export');
  assert.deepEqual([backup.tables.events.length, (await base.must('POST', '/api/verify', backup)).ok], [3001, true]);
  assert.ok(Math.max(...sizes) < 3_000_000, `read ${Math.max(...sizes)} characters at once`);

  // An AI that only asks how things are changes nothing that is in the file.
  const secret = await base.key();
  await base.must('POST', '/api/aeon/pause', {});
  sizes.length = 0;
  visits = [() => base.agent(secret, 'status'), () => base.agent(secret, 'next')];
  assert.equal((await base.must('GET', '/api/aeon/export')).tables.residents.length, 1);
  assert.deepEqual([visits.length, (await base.store.list('keys'))[0].last_seen !== null], [0, true]);

  disturbed = sizes.length + 5;
  await assert.rejects(base.must('GET', '/api/aeon/export'));
  assert.equal(sizes.length, disturbed + 1, 'it stops at the first read after the change');
  assert.equal((await base.must('GET', '/api/aeon/export')).tables.residents.length, 2, 'asking again helps');
});

test('a fingerprint is the same however the text arrives, and every character counts', async () => {
  const PIECE = 1024 * 1024;
  const printOf = async (parts) => {
    const print = startPrint();
    for (const part of parts) await print.add(part);
    return print.end();
  };
  // The face takes two places, the last one of the first piece and the one after it.
  const start = 'a'.repeat(PIECE - 1);
  const text = `${start}😀${'字'.repeat(PIECE)}`;
  assert.equal(await printOf([text]), await printOf([start, text.slice(PIECE - 1, PIECE), text.slice(PIECE)]));
  assert.notEqual(await printOf([text]), await printOf([text.replace('😀', '😁')]));
  assert.notEqual(await printOf([text]), await printOf([`${text}字`]));
  assert.equal(await printOf(['短']), await sha256(await sha256('短')));
});

test('a backup that cannot come back is identified before upload, counting the file alone', async (context) => {
  const base = openBase(context);
  await addResidents(base.ctx, 3);
  const file = await exportFile(base);
  const portable = new Blob([JSON.stringify(JSON.parse(await file.text()))]);
  const { largest_file: largest, largest_whole: whole } = await base.must('GET', '/api/aeon/copies');
  assert.deepEqual([largest, whole], [ONLINE.largest, ONLINE.whole]);
  assert.equal(whyNotBack(file.size, null), null);
  for (const more of [-28, -27, -26, -1, 0, 1, 26, 27, 28]) {
    const limits = { largest: file.size + more, whole: portable.size + more };
    const { post } = clientOf(base, limits);
    const allowed = more >= 0;
    assert.equal(whyNotBack(file.size, limits.largest) === null, allowed);
    assert.equal(whyNotBack(portable.size, limits.whole) === null, allowed);
    const wrapped = new Blob(['{"replace":true,"backup":', portable, '}']);
    const requests = [['/verify', portable], ['/aeon/restore/whole', portable], ['/aeon/import', wrapped]];
    for (const [path, body] of requests) {
      if (allowed) {
        const answer = await post(path, body);
        assert.ok(answer.ok || answer.stage === 'ready' || answer.imported?.residents === 3);
      } else await assert.rejects(post(path, body), { status: 413, code: 'too_large' });
    }
  }
});

test('a file that is larger than this place can take is refused before it is read', async (context) => {
  const base = openBase(context);
  const { largest_whole: largest } = await base.must('GET', '/api/aeon/copies');
  const { status, body } = await base.admin('POST', '/api/verify', { note: 'x'.repeat(largest) });
  assert.deepEqual([status, body.error.code], [413, 'too_large']);
  assert.equal((await base.admin('POST', '/api/aeon/copies')).body.error.code, 'no_copies');
});
