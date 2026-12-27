import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewLesson } from '../src/core/lessons.mjs';
import { appendResidents, changeResidentMemory, importedPreferences, retireResident, updateResident } from '../src/core/residents.mjs';
import { forSpace, newSpace } from '../src/core/spaces.mjs';
import { populateSpace, spaceKinds } from '../src/core/space-people.mjs';
import { transact } from '../src/core/tx.mjs';
import { addResidents, asBeforePieces, claimAll, openBase, reprint } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

const backupOf = (base) => base.must('GET', '/api/aeon/export');
const restore = (base, backup) => base.must('POST', '/api/aeon/import', { replace: true, backup });
const detail = (base, id) => base.must('GET', '/api/residents/' + id + '/life');

test('old residents and list imports remain controlled, blanks start empty and can be given work', async (t) => {
  const space = openBase(t);
  const { ctx } = space;
  const [old] = await addResidents(ctx, 1);
  await restore(space, await asBeforePieces(space, await backupOf(space)));
  const { members: [imported] } = await transact(ctx, (tx) => appendResidents(tx, { profiles: [{ name: '新雨', preferences: ['靠窗'] }] }));
  const { members, added } = await populateSpace(ctx, openBase(t).ctx, { kind: 'blank', count: 144 });
  assert.equal(added, 144);
  assert.equal(new Set(members.map((m) => m.name)).size, added);
  const [{ id }] = members;
  const { resident, memory } = await space.must('GET', '/api/residents/' + id);
  assert.deepEqual([resident.persona, ...Object.values(resident.core), memory.items], ['', '', '', '', []]);
  assert.deepEqual((await detail(space, id)).life.preferences, []);
  await updateResident(ctx, id, { persona: '投入細節' });
  await space.must('POST', '/api/tasks', { title: '觀察', brief: '描述窗外', resident_id: id });
  const task = await successful(space.agent(await space.key(), 'next'));
  assert.equal(task.you.persona, '投入細節');
  const { kinds } = await spaceKinds(ctx);
  assert.deepEqual([kinds[old], kinds[imported.id], kinds[id]], ['controlled', 'controlled', 'blank']);
  await restore(space, await backupOf(space));
  assert.deepEqual((await spaceKinds(ctx)).kinds, kinds);
});

test('invalid counts, duplicate, missing, retired and nonresident sources leave both stores unchanged', async (t) => {
  const daily = openBase(t);
  const space = openBase(t);
  const [id, retired] = await addResidents(daily.ctx, 2);
  await retireResident(daily.ctx, retired);
  const before = await backupOf(daily);
  const add = (body) => populateSpace(space.ctx, daily.ctx, body);
  for (const count of [0, -1, 145, 1.8, '1']) await assert.rejects(add({ kind: 'blank', count }), { code: 'invalid_input' });
  for (const ids of [[], [id, id], [id, null], [id, 'copy_x'], [id, 'res_gone'], [id, retired]]) await assert.rejects(add({ kind: 'copy', ids }));
  await assert.rejects(add({ kind: 'controlled' }), { code: 'invalid_input' });
  await assert.rejects(add({ kind: 'blank', count: 1, persona: '影響' }), { code: 'invalid_input' });
  await assert.rejects(populateSpace(daily.ctx, daily.ctx, { kind: 'copy', ids: [id] }));
  for (const table of ['residents', 'origins', 'memory_versions', 'lives', 'events']) assert.equal(await space.store.count(table), 0);
  assert.deepEqual(await backupOf(daily), before);
});

test('a batch from a separate daily space retains the selected order and distinguishes a preference from an ordinary fact', async (t) => {
  const { ctx, store } = openBase(t);
  const dailyRow = { id: 'daily', name: '日常', archived: false, created_at: new Date(ctx.now()).toISOString() };
  await store.createSpace(dailyRow, { ...dailyRow, id: 'legacy', name: '既有' });
  const { space } = await newSpace(ctx, { name: '選擇' });
  const rows = await store.spaces();
  const daily = forSpace(ctx, rows, 'daily');
  const target = forSpace(ctx, rows, space.id);
  const profiles = [{ name: '一', preferences: ['正午'], training: ['先記時間'] }, { name: '二', training: ['先記地點', '已撤回', '舊的寫法'] }];
  const { members: [one, two] } = await transact(daily, (tx) => appendResidents(tx, { profiles }));
  await changeResidentMemory(daily, one.id, 'add', { text: '之後私下記錄', kind: 'fact', importance: 7 });
  const { items: [, removed, changed] } = await daily.store.get('memory_versions', { resident_id: two.id, seq: 1 });
  await changeResidentMemory(daily, two.id, 'remove', { id: removed.id });
  await changeResidentMemory(daily, two.id, 'change', { id: changed.id, text: '之後私下改寫' });
  const input = { kind: 'copy', ids: [two.id, one.id] };
  const { members } = await populateSpace(target, daily, input);
  assert.deepEqual(members.map((item) => item.name), ['二', '一']);
  const ids = members.map((item) => item.id);
  const imported = await importedPreferences(target.store, ids);
  const [a, b] = await target.store.list('memory_versions');
  assert.deepEqual(a.items.map((item) => item.text), ['先記地點']);
  assert.deepEqual(b.items.map((item) => item.text), ['正午', '先記時間']);
  assert.deepEqual([...imported.get(ids[1])], [b.items[0].id]);
  assert.equal(await target.store.count('lives'), 0);
  assert.equal(await daily.store.count('residents'), 2);
  assert.equal(await store.count('residents'), 0);
});

test('a copied resident brings the initial character and aggregate tendencies into a real world, with private daily history withheld', async (t) => {
  const { base, id, key } = await firstMorning(t, {
    resident: { persona: '好奇', core: { values: '查證' }, auto_approve: true }, settings: { social: true, web_sources: ['https://example.org/'] },
  });
  const reader = await key('reader');
  await reader.read(await successful(reader.next()), 'first', 'roster', {
    open_question: '私人的待查問題', web_question: '私人的網路查詢', goal: { action: 'set', text: '第一個私人的目標' }, lesson: { text: '自動通過的私人心得' },
  });
  await updateResident(base.ctx, id, { persona: '後來的個性', core: { values: '後來的核心' }, auto_approve: false });
  const { lesson } = await reader.read(await successful(reader.next()), 'second', 'library', {
    goal: { action: 'set', text: '第二個私人的目標' }, lesson: { text: '人工核准的私人心得' },
  });
  await reviewLesson(base.ctx, lesson.id, { decision: 'approve' });
  await successful(reader.prepare(await successful(reader.next()), 'pending', 'route', { intent: '未完成的私人行動' }));
  const original = await backupOf(base);
  const space = openBase(t);
  const { ctx, store } = space;
  const { members: [{ id: copy }] } = await populateSpace(ctx, base.ctx, { kind: 'copy', ids: [id] });
  assert.notEqual(copy, id);
  assert.equal((await spaceKinds(ctx)).kinds[copy], 'copy');
  const { life, actions, growth } = await detail(space, copy);
  const source = await detail(base, id);
  const aggregate = (rows) => rows.map(({ context, support, counter, score }) => ({ context, support, counter, score }));
  const topics = (rows) => rows.map(({ name, count }) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(life.preferences, aggregate(source.life.preferences));
  assert.deepEqual([life.next_options, life.open_question, life.web_question], [[], '', '']);
  assert.deepEqual(topics(growth.interests), topics(source.growth.interests));
  assert.deepEqual([growth.goal, growth.history, growth.relationships], [null, [], []]);
  const inherited = (await store.get('lives', { resident_id: copy })).last.growth;
  assert.ok(inherited.interests.every(({ sources }) => sources.length === 0));
  assert.deepEqual([inherited.recent, inherited.contacts], [[], []]);
  assert.deepEqual([life.revision, life.completed, actions, life.last, life.enabled, life.remaining], [0, 0, [], null, false, 0]);
  assert.deepEqual([life.pending_id, life.connection, life.social, life.web_sources], [null, null, false, []]);
  for (const table of ['life_actions', 'life_sessions', 'keys', 'tasks', 'lessons']) assert.equal(await store.count(table), 0);
  const saved = await backupOf(space);
  assert.doesNotMatch(JSON.stringify(saved.tables), /私人|後來的個性|後來的核心/);
  const created = saved.tables.events.find((event) => event.kind === 'resident_created');
  assert.equal(created.data.source_id, id);
  assert.equal(created.data.source_memory, original.tables.memory_versions[0].id);
  const altered = structuredClone(saved);
  altered.tables.lives[0].preferences = [];
  const bad = await space.admin('POST', '/api/aeon/import', { replace: true, backup: await reprint(altered) });
  assert.equal(bad.status, 422);
  await restore(space, saved);
  const { world } = await space.must('POST', '/api/worlds', { name: '選購', template: 'harbor', residents: [copy] });
  await space.must('POST', '/api/worlds/' + world.id + '/start');
  const [{ packet }] = await claimAll(space, [copy], world.id);
  assert.equal(packet.you.persona, '好奇');
  assert.equal(packet.you.core.values, '查證');
  assert.deepEqual(packet.you.memory.items, []);
  assert.deepEqual(packet.you.life.preferences, life.preferences);
  assert.equal(packet.you.life.open_question, life.open_question);
  await changeResidentMemory(ctx, copy, 'add', { text: '副本才有' });
  await space.must('POST', '/api/life', { residents: [copy], steps: 4 });
  const agent = connection(space, await space.key({ type: 'life', resident_id: copy }), 'newreader');
  const next = await successful(agent.next());
  assert.deepEqual(next.preferences, life.preferences);
  await agent.read(next, 'second', 'library', { open_question: '圖書館？' });
  await restore(space, await backupOf(space));
  const changed = await detail(space, copy);
  assert.equal(changed.life.completed, 1);
  assert.equal(changed.life.preferences[0].support, life.preferences[0].support + 1);
  assert.equal(changed.life.open_question, '圖書館？');
  assert.deepEqual(await backupOf(base), original);
  await changeResidentMemory(base.ctx, id, 'reset', {});
  const local = await space.must('GET', '/api/residents/' + copy);
  assert.deepEqual(local.memory.items.map((item) => item.text), ['副本才有']);
});
