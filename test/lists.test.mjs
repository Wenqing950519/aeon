// The short lists the pages read. A page holds the first rows, and every number beside it still counts all of them.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { describeProgress } from '../src/core/progress.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { addResidents, claimAll, openBase, reprint, runningWorld } from './helpers.mjs';

const BUY = { kind: 'buy', quantity: 1 };
const PASS = { kind: 'pass' };
const act = (base, { key, taskId }, action) => base.agent(key, 'act', { task_id: taskId, action });

// One buys, one passes and one never answers.
async function mixedRound(base) {
  const { id, residents } = await runningWorld(base, 3, { template: 'harbor', max_rounds: 3 });
  const [first, second] = await claimAll(base, residents, id);
  await act(base, first, BUY);
  await act(base, second, PASS);
  await base.must('POST', `/api/worlds/${id}/settle`, { force: true });
  return { id, residents };
}

async function errands(base) {
  const { id, residents } = await runningWorld(base, 3, { template: 'procurement' });
  const [first, second] = await claimAll(base, residents, id);
  await act(base, first, { kind: 'orders' });
  await act(base, first, { kind: 'finish' });
  await act(base, second, { kind: 'orders' });
  return { id };
}

test('how far a world has come is the same counted as it goes and from its log', async (context) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'aeon-progress-'));
  const file = path.join(folder, 'aeon.sqlite');
  const store = openSqliteStore(file);
  const base = openBase(context, store);
  context.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  const { id: market } = await mixedRound(base);
  const { id: alone } = await errands(base);
  const { id: long } = await runningWorld(base, 2, { template: 'harbor', max_rounds: 60 });
  for (let round = 0; round < 45; round += 1) await base.must('POST', `/api/worlds/${long}/demo-round`, {});
  const { id: draft } = (await base.must('POST', '/api/worlds', { name: '還沒開始', template: 'harbor', residents: await addResidents(base.ctx, 1) })).world;

  const { worlds } = await base.must('GET', '/api/worlds');
  const progress = Object.fromEntries(worlds.map((world) => [world.id, world.progress]));
  // Only the one who bought something has a turn in the second round.
  assert.deepEqual(progress[market], { rounds: [[1, 3, 1, 1, 1], [2, 1, 0, 0, 0]], done: 0, all: 1 });
  assert.deepEqual(progress[alone], {
    done: 1, begun: 2, all: 3,
    alone: [{ name: '居民1', steps: 2, finished: true }, { name: '居民2', steps: 1, finished: false }, { name: '居民3', steps: 0, finished: false }],
  });
  assert.deepEqual([progress[long].rounds.length, progress[long].rounds[0][0], progress[long].rounds.at(-1)[0]], [40, 7, 46]);
  assert.deepEqual(progress[draft], { rounds: [], done: 0, all: null });

  // A file from before progress was kept: the column is gone, and opening the file works it out again.
  const read = async (from) => (await from.list('worlds')).map((world) => describeProgress(world, world.id === alone ? ['s01', 's02', 's03'] : null));
  const before = await read(store);
  const old = new DatabaseSync(file);
  old.exec('ALTER TABLE worlds DROP COLUMN progress; PRAGMA user_version = 0');
  old.close();
  const reopened = openSqliteStore(file);
  const after = await read(reopened);
  reopened.close();
  assert.deepEqual(after, before);
});

test('after a restore the worlds are as far as they were, whatever the file says about it', async (context) => {
  const base = openBase(context);
  await mixedRound(base);
  const { worlds: [{ progress }] } = await base.must('GET', '/api/worlds');
  const backup = await base.must('GET', '/api/aeon/export');
  const files = {
    'from before progress was kept': ({ progress: _, ...row }) => row,
    'with another progress than its log': (row) => ({ ...row, progress: null }),
  };
  for (const [which, change] of Object.entries(files)) {
    const other = openBase(context);
    const tables = { ...backup.tables, worlds: backup.tables.worlds.map(change) };
    await other.must('POST', '/api/aeon/import', { backup: await reprint({ ...backup, tables }) });
    assert.deepEqual((await other.must('GET', '/api/worlds')).worlds[0].progress, progress, `a file ${which}`);
  }
});

test('a page of worlds is short, and what it says about all of them is not', async (context) => {
  const base = openBase(context);
  const residents = await addResidents(base.ctx, 1);
  const open = async (name) => (await base.must('POST', '/api/worlds', { name, purpose: '好'.repeat(300), template: 'harbor', residents })).world.id;
  const ids = [];
  for (let index = 0; index < 53; index += 1) ids.push(await open(`世界${index}`));
  for (const id of ids.slice(0, 2)) await base.must('POST', `/api/worlds/${id}/start`, {});
  await base.must('POST', `/api/worlds/${ids[0]}/finish`, {});

  const first = await base.must('GET', '/api/worlds');
  assert.deepEqual([first.worlds.length, first.total, first.worlds[0].name, first.worlds[0].purpose.length], [50, 53, '世界52', 160]);
  assert.deepEqual(first.summary, {
    by_status: { running: 1, paused: 0, limit_reached: 0, draft: 51, finished: 1 },
    needs_you: { count: 51, names: [52, 51, 50, 49, 48].map((index) => `世界${index}`) },
    waiting: { total: 1, worlds: [{ id: ids[1], name: '世界1', waiting: 1 }] },
  });
  assert.deepEqual((await base.must('GET', '/api/worlds?from=50')).worlds.map(({ name }) => name), ['世界2', '世界1', '世界0']);
  assert.deepEqual((await base.must('GET', '/api/worlds?show=over')).worlds.map(({ id }) => id), [ids[0]]);
  assert.equal((await base.must('GET', '/api/worlds?show=going')).total, 52);
  assert.equal((await base.must('GET', '/api/worlds/names')).worlds.length, 53);

  const { worlds, counts } = await base.must('GET', '/api/lab');
  assert.deepEqual([worlds.length, worlds[0].status, counts.worlds.draft], [30, 'running', 51], 'what goes on comes first');
});

test('the activity log can be narrowed down, and an older page stays put while new entries come in', async (context) => {
  const base = openBase(context);
  const { id, residents } = await mixedRound(base);
  const { id: other } = await runningWorld(base, 1, { template: 'harbor', name: '另一個世界' });
  await base.must('PATCH', `/api/residents/${residents[0]}`, { persona: '改過的個性。' });
  const read = async (query = '') => base.must('GET', `/api/activity${query}`);
  const kinds = ({ entries }) => entries.map(({ kind }) => kind);
  const places = (entries) => entries.map(({ world_id: world, seq }) => `${world} ${seq}`);

  assert.deepEqual(new Set((await read(`?world=${id}`)).entries.map(({ world_id: world }) => world)), new Set([id]));
  assert.ok((await read('?world=aeon&limit=200')).entries.every(({ world_name: name }) => name === null));
  const decisions = await read(`?world=${id}&group=decisions`);
  assert.deepEqual(kinds(decisions), ['decision', 'decision', 'decision']);
  assert.deepEqual(decisions.entries.map(({ who, resident_name: name }) => [who, name]), [['admin', '居民3'], ['ai', '居民2'], ['ai', '居民1']]);
  assert.deepEqual(kinds(await read('?who=ai')), ['decision', 'decision']);
  // What the admin changed, not everything the admin did: opening a world is running AEON as usual.
  assert.deepEqual(kinds(await read('?who=stepped-in')), ['resident_changed', 'decision']);
  assert.deepEqual(kinds(await read('?who=stepped-in&group=decisions')), ['decision']);
  assert.deepEqual(kinds(await read(`?world=${other}&group=worlds`)), ['round_opened', 'world_started', 'world_created']);
  assert.deepEqual((await read('?group=nothing')).entries, []);

  const all = (await read('?limit=200')).entries;
  const first = await read('?limit=5');
  assert.deepEqual([places(first.entries), first.has_more], [places(all).slice(0, 5), true]);
  assert.equal(Object.values(first.share).reduce((sum, count) => sum + count, 0), all.length, 'the share counts more than the page');
  base.clock.minutes(1);
  await base.must('POST', `/api/worlds/${other}/pause`, {});
  assert.deepEqual(places((await read(`?limit=5&from=5&until=${first.until}`)).entries), places(all).slice(5, 10));
  assert.equal((await read('?limit=1')).entries[0].kind, 'world_paused');
});

test('the activity log shows what one AI did on one day, and everything about one resident', async (context) => {
  const base = openBase(context);
  const { id, residents: [first, second] } = await runningWorld(base, 2, { template: 'harbor', max_rounds: 3 });
  const play = async (label, resident) => {
    const key = await base.key({ type: 'resident', resident_id: resident }, label);
    const { body: { task } } = await base.agent(key, 'next');
    await base.agent(key, 'act', { task_id: task.id, action: { kind: 'pass' } });
    return (await base.must('GET', '/api/keys')).keys.find((row) => row.label === label).id;
  };
  const one = await play('甲的 AI', first);
  base.clock.minutes(24 * 60);
  const morning = new Date(base.clock.now).toISOString();
  const two = await play('乙的 AI', second);
  await base.must('POST', `/api/residents/${first}/memory/add`, { text: '今天記下的事。' });
  const read = async (query) => (await base.must('GET', `/api/activity?${query}`)).entries;
  const kinds = (entries) => entries.map(({ kind, world_id: world }) => `${kind} ${world === id ? 'world' : 'aeon'}`);

  assert.deepEqual(kinds(await read(`key=${one}`)), ['decision world']);
  assert.deepEqual([(await read(`key=${one}&since=${morning}`)).length, kinds(await read(`key=${two}&since=${morning}`))], [0, ['decision world']]);
  const yesterday = new Date(base.clock.now - 1).toISOString();
  assert.ok((await read(`until=${yesterday}`)).every(({ at }) => at < morning) && (await read(`since=${morning}`)).every(({ at }) => at >= morning));
  assert.deepEqual(kinds(await read(`resident=${first}`)), ['memory_edit aeon', 'decision world', 'key_created aeon', 'resident_created aeon']);
  assert.deepEqual(kinds(await read(`resident=${second}&world=${id}&since=${morning}`)), ['decision world']);
  const answer = await base.must('GET', `/api/activity?resident=${second}`);
  assert.equal(Object.values(answer.share).reduce((sum, count) => sum + count, 0), answer.entries.length, 'the share is about the same entries');
});

test('finished tasks are counted by the days of whoever looks', async (context) => {
  const base = openBase(context);
  base.clock.now = Date.parse('2026-12-25T12:00:00Z');
  const [id] = await addResidents(base.ctx, 1);
  const finishAt = async (moment) => {
    base.clock.now = Date.parse(moment);
    const { task } = await base.must('POST', '/api/tasks', { title: '寫一句話', brief: '寫一句話。', resident_id: id });
    await base.must('POST', `/api/tasks/${task.id}/paste`, { text: '好了。' });
  };
  // 23:30 yesterday and 00:30 today in Taipei; both are the same day in UTC.
  for (const moment of ['2026-12-25T15:30:00Z', '2026-12-25T16:30:00Z']) await finishAt(moment);
  const midnight = '2026-12-12T16:00:00.000Z';
  const { residents: [row] } = await base.must('GET', `/api/residents?since=${midnight}`);
  assert.deepEqual([row.days.length, row.days.slice(-2), row.tasks_done], [14, [1, 1], 2]);
  const { days, counts } = await base.must('GET', `/api/residents/${id}?since=${midnight}`);
  assert.deepEqual([days, counts.tasks_done], [row.days, 2]);
  assert.deepEqual((await base.must('GET', '/api/residents')).residents[0].days.slice(-2), [0, 2]);
});

test('a resident brings what they did in each world, from the answers themselves', async (context) => {
  const base = openBase(context);
  const { id, residents } = await mixedRound(base);
  const rounds = [];
  for (const resident of residents) {
    const { worlds: [world] } = await base.must('GET', `/api/residents/${resident}/worlds`);
    assert.deepEqual([world.id, world.round], [id, 2]);
    rounds.push([world.rounds, world.tasks_done]);
  }
  assert.deepEqual(rounds, [[[[1, 'acted']], 1], [[[1, 'passed']], 1], [[[1, 'skipped']], 0]]);
  assert.equal((await base.admin('GET', '/api/residents/res_nobody/worlds')).status, 404);
});

test('every version of a memory says what it changed, a page at a time', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/settings', { memory_limit: 60 });
  const [id] = await addResidents(base.ctx, 1);
  const change = (command, body) => base.must('POST', `/api/residents/${id}/memory/${command}`, body);
  for (let index = 1; index <= 51; index += 1) await change('add', { text: `第 ${index} 件事` });
  const { memory } = await base.must('GET', `/api/residents/${id}`);
  await change('change', { id: memory.items[0].id, text: '換個說法' });
  await change('change', { id: memory.items[1].id, importance: 9 });
  await change('reset', {});

  const read = async (from) => base.must('GET', `/api/residents/${id}/versions?from=${from}`);
  const { versions, total, sizes } = await read(0);
  assert.deepEqual([versions.length, total, sizes.length, sizes.at(0), Math.max(...sizes), sizes.at(-1)], [50, 55, 55, 0, 51, 0]);
  assert.deepEqual(versions.slice(0, 4).map(({ changes }) => [changes.total, changes.first[0]]), [
    [51, { kind: 'removed', text: '換個說法', id: memory.items[0].id }], [1, { kind: 'changed', text: '第 2 件事', before: null }],
    [1, { kind: 'changed', text: '換個說法', before: '第 1 件事' }], [1, { kind: 'added', text: '第 51 件事' }],
  ]);
  assert.equal(versions[0].changes.first.length, 3);
  const last = await read(50);
  assert.deepEqual([last.versions.length, last.versions.at(-1).reason, last.versions.at(-1).changes], [5, 'initial', null]);
  assert.deepEqual(last.versions[0].changes.first, [{ kind: 'added', text: '第 4 件事' }], 'the first row of a page is compared as well');
});

test('lessons wait with the suspicious ones first, and everybody who wrote one is counted', async (context) => {
  const base = openBase(context);
  const residents = await addResidents(base.ctx, 2);
  const lesson = (index, extra) => ({
    op: 'insert', table: 'lessons',
    row: { id: `les_${index}`, resident_id: residents[index % 2], text: `心得 ${index}`, kind: 'lesson', importance: 5, status: 'pending', flags: [], proposed_by: 'admin', source: { via: 'ai' }, created_at: new Date(base.ctx.now() + index).toISOString(), ...extra },
  });
  await base.store.commit([
    ...Array.from({ length: 61 }, (_, index) => lesson(index)),
    lesson(62, { flags: ['injection_like'] }), lesson(63, { flags: ['outside_contact'] }),
    lesson(70, { status: 'approved', reviewed_at: '2026-12-26T09:00:00.000Z' }), lesson(71, { status: 'rejected', reviewed_at: '2026-12-26T10:00:00.000Z' }),
  ]);
  const { lessons, total, summary } = await base.must('GET', '/api/lessons?status=pending');
  assert.deepEqual([lessons.slice(0, 4).map(({ id }) => id), lessons.length, total], [['les_62', 'les_63', 'les_0', 'les_1'], 50, 63]);
  assert.deepEqual([summary.by_status, summary.flagged], [{ pending: 63, approved: 1, rejected: 1 }, 2]);
  assert.deepEqual(summary.residents.map(({ name, pending }) => [name, pending]), [['居民1', 32], ['居民2', 31]]);
  assert.deepEqual((await base.must('GET', '/api/lessons?status=pending&from=50')).lessons.at(-1).id, 'les_60');
  assert.deepEqual((await base.must('GET', '/api/lessons?status=decided')).lessons.map(({ id }) => id), ['les_71', 'les_70']);
  const own = await base.must('GET', `/api/lessons?status=approved&resident=${residents[0]}`);
  assert.deepEqual([own.lessons.map(({ id }) => id), own.total, own.summary.by_status.pending], [['les_70'], 1, 32]);
});

test('a list of names is only read whole when somebody opens it', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/eras', { name: '名單', kind: 'profiles', initial: { version: 1, profiles: [{ name: '甲', persona: '話很多。' }, { name: '乙' }] } });
  const { eras } = await base.must('GET', '/api/eras');
  assert.ok(eras.every((era) => era.members === undefined));
  const [living, list] = eras;
  assert.deepEqual([living.kind, living.count, list.count], ['living', 0, 2]);
  const short = (await base.must('GET', '/api/eras?members=1')).eras[1].members;
  assert.deepEqual([short.map(({ name }) => name), short[0].persona], [['甲', '乙'], undefined]);
  const { era } = await base.must('GET', `/api/eras/${list.id}`);
  assert.deepEqual(era.members.map(({ name, persona }) => [name, persona]), [['甲', '話很多。'], ['乙', '']]);
  assert.equal((await base.admin('GET', '/api/eras/era_none')).status, 404);
});
