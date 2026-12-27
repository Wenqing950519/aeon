// Putting a backup back in parts: whatever goes wrong on the way, AEON stays as it was and somebody can try again.
// The files travel the way the page sends them, see public/js/restore.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bringIn, clearUp, giveUp, kindOf, putBack } from '../public/js/restore.mjs';
import { writeLines } from '../src/core/backup-lines.mjs';
import { canonical } from '../src/core/canonical.mjs';
import { brokenEvent } from '../src/core/record.mjs';
import { createResident } from '../src/core/residents.mjs';
import { AEON_LOG } from '../src/core/tx.mjs';
import { SAVED } from '../src/store/schema.mjs';
import { addResidents, asBeforePieces, claimAll, clientOf, exportFile, openBase, runningWorld } from './helpers.mjs';

const HOUR = 60; // minutes
const PRESENT = [...SAVED, 'keys', 'life_sessions', 'changes'];
const everything = async (base) => Object.fromEntries(await Promise.all(PRESENT.map(async (table) => [table, await base.store.list(table)])));
const names = async (base) => (await base.store.list('residents')).map(({ name }) => name);
const quietly = { show() {}, isStopped: () => false };
const inParts = { kind: 'lines', ...quietly };

// An AEON with a bit of everything, and the file a person gets of it.
async function source(context, residents = 3) {
  const base = openBase(context);
  const { id, residents: people } = await runningWorld(base, residents, { template: 'harbor' });
  const [seat] = await claimAll(base, people.slice(0, 1), id);
  assert.equal((await base.agent(seat.key, 'act', { task_id: seat.taskId, action: { kind: 'pass' } })).status, 200);
  await base.must('POST', '/api/aeon/settings', { name: '小港' });
  return { base, file: await exportFile(base) };
}

// Somebody else's AEON, that the file takes the place of.
async function inUse(context) {
  const base = openBase(context);
  await addResidents(base.ctx, 2, { persona: '原本就在這裡的居民。' });
  await base.key();
  return base;
}

const read = async (file) => JSON.parse(await file.text());

// A file like the ones AEON writes, with other contents.
async function writeFile({ format = 'aeon-backup-6', exported_at: at, tables }) {
  const all = SAVED.map((table) => [table, tables[table].length ? [tables[table].map((row) => canonical(row))] : []]);
  return new Blob(await Array.fromAsync(writeLines({ format, at, tables: all })));
}

// AEON clears away by itself what was given up. Nobody waits for that, except a test.
async function untilGone({ store }) {
  const deadline = Date.now() + 60_000;
  while (await store.count('restoring')) {
    if (Date.now() >= deadline) {
      const [current] = await store.list('restoring');
      assert.fail('cleanup did not finish in 60 seconds, last stage: ' + current?.state.stage);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const asOpen = (task) => (task.status === 'claimed' ? { ...task, status: 'open', claimed_by: null, lease_until: null } : task);

// What is there now is what the file holds, and the one entry about having put it back.
async function isBack(base, file) {
  const [then, now] = [await read(file), await read(await exportFile(base))];
  const isEntry = ({ kind }) => kind === 'backup_imported';
  assert.equal(now.tables.events.filter(isEntry).length, 1);
  now.tables.events = now.tables.events.filter((event) => !isEntry(event));
  // Pieces are addressed by id. Expanding a v3 packet and sharing it again may change their insertion order.
  const byId = (left, right) => left.id.localeCompare(right.id);
  for (const { tables } of [then, now]) tables.pieces.sort(byId);
  assert.deepEqual(now.tables, { ...then.tables, tasks: then.tables.tasks.map(asOpen) });
  assert.equal(await brokenEvent(await base.store.list('events', { where: { world_id: AEON_LOG }, order: 'seq' })), null);
  assert.deepEqual([await base.store.count('keys'), await base.store.leftovers()], [0, []], 'no connection is in a file, and nothing is left of the way there');
}

test('a backup comes back in parts, however they are cut and however little is done at a time', async (context) => {
  const { file } = await source(context);
  assert.equal(await kindOf(file), 'lines');
  for (const limits of [{}, { part: 5000, rows: 30 }, { part: 1777, rows: 1 }]) {
    const base = await inUse(context);
    const client = clientOf(base, limits);
    const { id, stage, replaces, contents, newer, closes, seen } = await bringIn(client, file, inParts);
    assert.deepEqual([stage, replaces, contents.residents, contents.worlds, newer, closes.length], ['ready', true, 3, 1, 3, 1]);
    const { stage: last, imported } = await clearUp(client, await putBack(client, id, true, seen), quietly);
    assert.deepEqual([last, imported.residents], ['done', 3]);
    await isBack(base, file);
  }
});

test('until the last moment nothing of what is there is touched, and every answer says how far it has come', async (context) => {
  const { file } = await source(context);
  const base = await inUse(context);
  const before = await everything(base);
  const client = clientOf(base, { part: 4000, rows: 200 });
  const heard = [];
  const watching = {
    async post(path, body) {
      const answer = await client.post(path, body);
      if (path.endsWith('/finish')) return answer;
      heard.push(answer);
      assert.deepEqual(await everything(base), before);
      return answer;
    },
  };
  const { id, seen } = await bringIn(watching, file, inParts);
  const places = heard.filter(({ stage }) => stage === 'read');
  const goesOn = ({ from, take }, before) => from > before.from || (from === before.from && take > before.take);
  assert.ok(places.length > 3 && places[0].from === 0 && places.every((place, index) => place.size === file.size && (!index || goesOn(place, places[index - 1]))));
  const checks = heard.filter(({ stage }) => stage === 'check');
  assert.ok(checks.length > 0 && checks.every(({ done, total }, index) => done <= total && done >= (checks[index - 1]?.done ?? 0)));
  assert.deepEqual([...new Set(heard.map(({ stage }) => stage))], ['read', 'check', 'ready']);

  await clearUp(client, await putBack(watching, id, true, seen), quietly);
  await isBack(base, file);
});

test('whatever ends it halfway leaves everything as it was, and the next attempt goes through', async (context) => {
  const { file } = await source(context, 1);
  const base = await inUse(context);
  const before = await everything(base);
  context.mock.method(console, 'error', () => {});
  const { commit } = base.store;
  let id = null;
  let seen = null;
  let isIn = false;
  let stops = 0;
  // The program is stopped before its second step, before its third one and so on, until the exchange came before that.
  for (; !isIn; stops += 1) {
    let isGone = false;
    let left = stops + 1;
    base.store.commit = async (operations) => {
      isGone ||= left === 0;
      if (isGone) throw new Error('the program was stopped');
      left -= 1;
      await commit(operations);
      isIn ||= operations.some(({ op }) => op === 'exchange');
      if (isIn) isGone = true; // The exchange succeeded, but the answer did not get through.
    };
    const client = clientOf(base, { part: 6000, rows: 100 });
    const listen = () => { if (isGone) throw Object.assign(new Error('nobody answers'), { code: 'gone' }); };
    const untilThen = {
      async post(path, body) {
        listen();
        const answer = await client.post(path, body).catch((error) => { listen(); throw error; });
        listen();
        return answer;
      },
    };
    await assert.rejects((async () => {
      ({ id, seen } = await bringIn(untilThen, file, inParts));
      await putBack(untilThen, id, true, seen);
    })(), { code: 'gone' });
    base.store.commit = commit;
    if (!isIn) assert.deepEqual(await everything(base), before, `stopped before step ${stops + 2}`);
  }
  assert.ok(stops > 15, `${stops} steps`);

  // The answer to the last request never came. Asking again tells what happened, and it happened once.
  const again = clientOf(base);
  const { stage, imported } = await clearUp(again, await putBack(again, id, true, seen), quietly);
  assert.deepEqual([stage, imported.residents], ['done', 1]);
  await isBack(base, file);
});

test('a file that was changed, or lost something on the way, is refused, and nothing is replaced', async (context) => {
  const { file } = await source(context);
  const bytes = Buffer.from(await file.arrayBuffer());
  const part = Math.ceil(bytes.length / 5);
  const [second, third, fourth] = [1, 2, 3].map((parts) => parts * part);
  const place = bytes.indexOf('"hash":"', third) + 10;
  assert.ok(place > third && place < fourth, 'in the third part');
  const lineAt = (from) => bytes.indexOf('\n', from) + 1;
  const start = lineAt(lineAt(bytes.indexOf('"events":[')));
  const end = lineAt(start);
  const [, FILE_CHANGED, FILE_BROKEN, FILE_CUT] = [null, '檔案在匯出後被改過。', '檔案損壞了，或是在匯出後被改過。', '檔案不完整，可能沒有下載完。請重新匯出，或換一份檔案。'];
  const separator = bytes.indexOf('},\n{') + 1;
  assert.ok(separator > 0);
  const damages = {
    'the separator of two rows': [[bytes.subarray(0, separator), bytes.subarray(separator + 1)], FILE_BROKEN],
    'one character in the third part': [[bytes.subarray(0, place), bytes[place] === 97 ? 'b' : 'a', bytes.subarray(place + 1)], FILE_CHANGED],
    'one character that belongs to the form of a row': [[bytes.subarray(0, start), '[', bytes.subarray(start + 1)], FILE_BROKEN],
    'a character that is no text': [[bytes.subarray(0, place), Uint8Array.of(0xff), bytes.subarray(place + 1)], FILE_BROKEN],
    'a whole row': [[bytes.subarray(0, start), bytes.subarray(end)], FILE_CHANGED],
    'the third part': [[bytes.subarray(0, third), bytes.subarray(fourth)], FILE_BROKEN],
    'a row that comes twice': [[bytes.subarray(0, end), bytes.subarray(start)], FILE_CHANGED],
    'the second part twice': [[bytes.subarray(0, third), bytes.subarray(second)], FILE_BROKEN],
    'the end': [[bytes.subarray(0, -40)], FILE_CUT],
    'the end, at the end of a row': [[bytes.subarray(0, start)], FILE_CUT],
  };
  const base = await inUse(context);
  const before = await everything(base);
  const client = clientOf(base, { part });
  for (const [what, [pieces, reason]] of Object.entries(damages)) {
    const found = await bringIn(client, new Blob(pieces), inParts);
    assert.deepEqual([found.stage, found.reason], ['refused', reason], what);
    assert.deepEqual((await putBack(client, found.id, true).catch(({ code }) => ({ stage: code }))).stage === 'done', false, what);
    await untilGone(base);
    assert.deepEqual([await everything(base), await base.store.leftovers()], [before, []], what);
  }
});

test('a part that comes twice, too early or not at all changes nothing: the answer says where to go on', async (context) => {
  const { file } = await source(context);
  const base = await inUse(context);
  const part = 3000;
  const client = clientOf(base, { part });
  const { id, ...first } = await client.post('/aeon/restore', { size: file.size });
  assert.deepEqual(first, { stage: 'read', from: 0, take: part, size: file.size });
  const send = ({ from, take }) => client.post(`/aeon/restore/${id}/part?from=${from}`, file.slice(from, from + take));
  assert.equal((await send({ from: part, take: part })).from, 0, 'the first part is not there yet');
  const second = await send(first);
  assert.ok(second.from > 0 && second.from <= part);
  assert.deepEqual(await send(first), second);
  assert.deepEqual(await client.post(`/aeon/restore/${id}/next`), second, 'asked without a part');

  for (let now = second; now.stage === 'read';) {
    const both = await Promise.all([send(now), send(now)]);
    assert.ok(both.every(({ stage, from }) => stage !== 'read' || from >= now.from));
    const { take } = both.find(({ stage }) => stage === 'read') ?? now;
    now = { ...await client.post(`/aeon/restore/${id}/next`), take };
  }
  const { seen } = await client.post('/aeon/restore/' + id + '/next');
  const twice = await Promise.all([putBack(client, id, true, seen), putBack(client, id, true, seen)]);
  assert.ok(twice.every(({ stage }) => ['tidy', 'done'].includes(stage)));
  await clearUp(client, twice[0], quietly);
  await isBack(base, file);
});

test('of two attempts only the newer one goes on, and the other one hears about it', async (context) => {
  const { file } = await source(context);
  const other = await exportFile(await inUse(context));
  const base = openBase(context);
  const client = clientOf(base, { part: 4000 });
  const first = await client.post('/aeon/restore', { size: other.size });
  await client.post(`/aeon/restore/${first.id}/part?from=0`, other.slice(0, 4000));
  const second = await bringIn(client, file, inParts);
  for (const path of ['next', 'part?from=0', 'finish', 'stop']) {
    await assert.rejects(client.post(`/aeon/restore/${first.id}/${path}`, path.startsWith('part') ? other.slice(0, 4000) : {}), { status: 409, code: 'restore_over' });
  }
  await clearUp(client, await putBack(client, second.id, false, second.seen), quietly);
  await isBack(base, file);

  const [one, two] = await Promise.allSettled([bringIn(client, file, inParts), bringIn(client, other, inParts)]);
  const [ready] = [one, two].filter(({ value }) => value?.stage === 'ready');
  assert.ok(ready, 'one of two at the same moment gets there');
  await giveUp(client, ready.value.id);
  await untilGone(base);
  await isBack(base, file);
});

test('people and AIs go on while a backup comes in, and only a yes to replacing takes that away', async (context) => {
  const { file } = await source(context);
  const base = openBase(context);
  const client = clientOf(base, { part: 4000 });
  let added = 0;
  const show = () => { added += 1; };
  const busy = {
    async post(path, body) {
      if (path.includes('/part')) await addResidents(base.ctx, 1, { name: `途中的人${added}` });
      return client.post(path, body);
    },
  };
  const { id, newer, replaces } = await bringIn(busy, file, { kind: 'lines', show, isStopped: () => false });
  const people = await names(base);
  assert.deepEqual([replaces, newer], [true, people.length]);
  await assert.rejects(putBack(client, id, false), { code: 'aeon_not_empty' });
  assert.deepEqual(await names(base), people);

  // Somebody is quicker by a moment: it was empty when the answer came.
  const empty = openBase(context);
  const there = clientOf(empty);
  const ready = await bringIn(there, file, inParts);
  assert.equal(ready.replaces, false);
  const { commit } = empty.store;
  empty.store.commit = async (operations) => {
    if (operations.some(({ op }) => op === 'exchange')) {
      empty.store.commit = commit;
      await addResidents(empty.ctx, 1, { name: '剛好在這時候來的人' });
    }
    return commit(operations);
  };
  await assert.rejects(putBack(there, ready.id, false, ready.seen), { code: 'aeon_not_empty' });
  assert.deepEqual(await names(empty), ['剛好在這時候來的人']);
  await clearUp(there, await putBack(there, ready.id, true, (await there.post('/aeon/restore/' + ready.id + '/next')).seen), quietly);
  await isBack(empty, file);
});

test('a command that was under way when everything changed places starts over on what is there then', async (context) => {
  const { file } = await source(context);
  const base = await inUse(context);
  const client = clientOf(base);
  const { id, seen } = await bringIn(client, file, inParts);
  const { commit } = base.store;
  base.store.commit = async (operations) => {
    base.store.commit = commit;
    await clearUp(client, await putBack(client, id, true, seen), quietly);
    return commit(operations);
  };
  await createResident(base.ctx, { name: '剛好在這時候來的人' });
  assert.deepEqual(await names(base), ['居民1', '居民2', '居民3', '剛好在這時候來的人']);
  const log = await base.store.list('events', { where: { world_id: AEON_LOG }, order: 'seq' });
  assert.deepEqual([await brokenEvent(log), log.at(-2).kind, log.at(-1).kind], [null, 'backup_imported', 'resident_created']);
});

test('a file from an earlier AEON, or one that went through an editor, comes at once and goes the same way', async (context) => {
  const { base: from, file } = await source(context);
  const backup = await read(file);
  const files = {
    'the first release': new Blob([readFileSync(new URL('./fixtures/legacy-aeon.json', import.meta.url))]),
    'before pieces': new Blob([JSON.stringify(await asBeforePieces(from, backup))]),
    'through an editor': new Blob([JSON.stringify(backup, null, 2)]),
    'in another order': new Blob([JSON.stringify(Object.fromEntries(Object.entries(backup).sort()))]),
  };
  for (const [what, old] of Object.entries(files)) {
    assert.equal(await kindOf(old), 'whole', what);
    const base = await inUse(context);
    const before = await everything(base);
    const client = clientOf(base, { rows: 100 });
    const { id, stage, seen } = await bringIn(client, old, { kind: 'whole', ...quietly });
    assert.equal(stage, 'ready', what);
    assert.deepEqual(await everything(base), before, what);
    await clearUp(client, await putBack(client, id, true, seen), quietly);
    if (what !== 'the first release') await isBack(base, file);
    assert.equal((await base.store.list('residents')).length, what === 'the first release' ? 1 : 3);
  }
  const base = await inUse(context);
  const wrong = new Blob([JSON.stringify({ ...backup, fingerprint: 'x' })]);
  assert.deepEqual(await bringIn(clientOf(base), wrong, { kind: 'whole', ...quietly }), { id: null, stage: 'refused', reason: '檔案在匯出後被改過。' });
});

test('what is no backup, or one from an AEON of the future, is told apart', async (context) => {
  const { file } = await source(context, 1);
  assert.equal(await kindOf(new Blob([JSON.stringify({ format: 'aeon-record-1', events: [] })])), 'other');
  assert.equal(await kindOf(new Blob(['一封信。'])), 'other');
  assert.equal(await kindOf(new Blob([])), 'other');
  const base = openBase(context);
  const client = clientOf(base);
  const newer = await writeFile({ ...await read(file), format: 'aeon-backup-7' });
  const older = await writeFile({ ...await read(file), format: 'aeon-backup-3' });
  const NEWER = '它來自比較新的紀元。請先把這裡的紀元更新到同一版，再放回來。';
  assert.equal((await bringIn(client, newer, inParts)).reason, NEWER);
  assert.equal((await bringIn(client, older, inParts)).reason, '備份內容與格式不符。');
  assert.equal((await bringIn(client, new Blob([JSON.stringify(await read(newer))]), { kind: 'whole', ...quietly })).reason, NEWER);
  await untilGone(base);
  assert.equal((await bringIn(client, new Blob(['一封信。']), inParts)).stage, 'refused');
  await untilGone(base);
});

test('a made-up file with a correct fingerprint is looked through like any other', async (context) => {
  const { file } = await source(context);
  const { tables, ...backup } = await read(file);
  const base = openBase(context);
  const client = clientOf(base, { part: 5000, rows: 20 });
  const refused = async (changed) => (await bringIn(client, await writeFile({ ...backup, tables: { ...tables, ...changed } }), inParts)).reason;
  assert.equal(await refused({ residents: tables.residents.slice(1) }), '內容不合規則，沒有還原任何資料。');
  assert.equal(await refused({ events: tables.events.toSpliced(1, 1) }), '活動紀錄前後接不起來。');
  assert.equal(await refused({ worlds: tables.worlds.map((world) => ({ ...world, state: {} })) }), '世界「測試世界」的內容不合規則，沒有還原任何資料。');
  assert.equal(await refused({ settings: [...tables.settings, ...tables.settings] }), '內容不合規則，沒有還原任何資料。', 'the same row twice');
  await untilGone(base);
  assert.deepEqual([await names(base), await base.store.leftovers()], [[], []]);
});

test('a row that is longer than a part makes the next part longer, up to a point', async (context) => {
  const from = openBase(context);
  const { task } = await from.must('POST', '/api/tasks', { title: '記下故事', brief: '請寫下聽過的故事。' });
  const key = await from.key();
  await from.agent(key, 'next');
  const report = { summary: '整理好了', content: '很長的故事。'.repeat(600) };
  assert.equal((await from.agent(key, 'report', { task_id: task.id, report })).status, 200);
  const file = await exportFile(from);
  const base = openBase(context);
  const taken = [];
  const watch = { kind: 'lines', isStopped: () => false, show: ({ stage, take }) => { if (stage === 'read') taken.push(take); } };
  assert.equal((await bringIn(clientOf(base, { part: 4000 }), file, watch)).stage, 'ready');
  assert.deepEqual([Math.max(...taken), taken.at(0)], [16_000, 4000]);
  assert.deepEqual((await bringIn(clientOf(base, { part: 1000 }), file, inParts)).reason, '有一筆內容太長，這裡放不進去。');
  await untilGone(base);
});

test('whoever stops leaves nothing behind, and what nobody goes on with is cleared away after a day', async (context) => {
  const { file } = await source(context);
  const base = await inUse(context);
  const before = await everything(base);
  const client = clientOf(base, { part: 4000, rows: 50 });
  for (const wanted of ['read', 'check']) {
    let now = null;
    const watch = { kind: 'lines', show: (answer) => { now = answer; }, isStopped: () => now?.stage === wanted && (wanted !== 'read' || now.from > 0) };
    assert.equal(await bringIn(client, file, watch), null, wanted);
    await untilGone(base);
    assert.deepEqual([await everything(base), await base.store.leftovers()], [before, []], wanted);
  }

  await bringIn(client, file, inParts); // The page is closed before anybody decides.
  const lookIn = () => base.must('GET', '/api/aeon/copies');
  base.clock.minutes(23 * HOUR);
  await lookIn();
  assert.equal(await base.store.count('restoring'), 1, 'they may come back to it');
  base.clock.minutes(2 * HOUR);
  await lookIn();
  assert.deepEqual([await base.store.count('restoring'), await base.store.leftovers()], [0, []]);
  assert.deepEqual(await everything(base), before);
});

test('a backup that is made while another one comes in has nothing of that one', async (context) => {
  const { file } = await source(context);
  const base = await inUse(context);
  const before = await (await exportFile(base)).text();
  const { id } = await bringIn(clientOf(base), file, inParts);
  assert.equal(await (await exportFile(base)).text(), before);
  await giveUp(clientOf(base), id);
  assert.equal(await base.store.count('restoring'), 0);
});
