import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBase, reprint } from './helpers.mjs';
import { firstMorning, successful } from './life-helpers.mjs';

async function sample(t) {
  const morning = await firstMorning(t, { resident: { auto_approve: true, persona: '舊描述', core: { role: '聽眾' } } });
  const { id, key, base } = morning;
  const a = await key('alive');
  const saved = await a.read(await successful(a.next()), 'morning', 'roster', { open_question: '明天呢？', lesson: { text: '週末有人值班。' } });
  const { snapshot } = await base.must('POST', `/api/residents/${id}/snapshots`, { revision: saved.revision });
  const world = async (condition, options = {}, learning = true) => {
    const research = { snapshots: { [id]: snapshot.id }, condition, learning };
    const body = { name: '試驗', template: 'harbor', residents: [id], research, seed: 6, ...options };
    const { world, people } = await base.must('POST', '/api/worlds', body);
    const studyKey = await base.key({ type: 'world', world_id: world.id });
    await base.must('POST', `/api/worlds/${world.id}/start`, {});
    const call = (op, body) => base.agent(studyKey, op, body);
    return { world, copy: people[0].resident_id, call, packet: await successful(call('next')) };
  };
  return { ...morning, snapshot, world, a };
}

test('a sample requested from an old profile is refused even when memory and life revision are unchanged', async (t) => {
  const { base, id } = await firstMorning(t);
  const path = `/api/residents/${id}`;
  const { profile_version, memory } = await base.must('GET', path);
  await base.must('PATCH', path, { name: '明日', core: { values: '慢慢探索' } });
  const input = { revision: 0, memory_version: memory.id, profile_version };
  const old = await base.admin('POST', path + '/snapshots', input);
  assert.equal(old.status, 409);
  assert.equal((await base.must('GET', path + '/snapshots')).snapshots.length, 0);
  const fresh = await base.must('GET', path);
  const { snapshot } = await base.must('POST', path + '/snapshots', { ...input, profile_version: fresh.profile_version });
  assert.equal(snapshot.profile.name, '明日');
});

test('one sample creates a matched study with three anonymous, frozen drafts and reports incomplete controls', async (t) => {
  const { base, id, snapshot, detail } = await sample(t);
  const original = await detail();
  const path = `/api/residents/${id}`;
  const input = { snapshot_id: snapshot.id, name: '採購對照', config: { budget: 13, max_steps: 2 }, seed: 22 };
  for (const patch of [{ snapshot_id: 'missing' }, { config: { max_steps: 1 } }, { learning: true }]) {
    const bad = await base.admin('POST', path + '/comparisons', { ...input, ...patch });
    assert.ok(bad.status === 422 || bad.status === 409);
    assert.equal(await base.store.count('worlds'), 0);
  }
  const plan = await base.must('POST', path + '/comparisons', input);
  assert.equal(plan.worlds.length, 3);
  const { branches } = await base.must('GET', path + '/snapshots');
  assert.deepEqual(new Set(branches.map((b) => b.condition)), new Set(['full', 'baseline', 'no_preferences']));
  assert.equal(await base.store.count('tasks'), 0);
  assert.equal(new Set(branches.map((b) => b.resident_id)).size, 3);
  for (const row of branches) {
    assert.equal(row.comparison_id, plan.comparison_id);
    assert.equal(row.snapshot_id, snapshot.id);
    assert.deepEqual([row.learning, row.world.seed, row.world.status], [false, 22, 'draft']);
    assert.doesNotMatch(row.world.name, /完整|偏好|取樣|baseline|full/);
    const world = await base.store.get('worlds', { id: row.world.id });
    assert.equal(world.freeze_memory, true);
    assert.equal(world.config.max_steps, 2);
    if (row.condition === 'baseline') continue;
    await base.must('POST', `/api/worlds/${row.world.id}/start`);
    const key = await base.key({ type: 'world', world_id: row.world.id });
    const packet = await successful(base.agent(key, 'next'));
    assert.equal(packet.you.life.preferences.length, row.condition === 'full' ? 1 : 0);
    const move = (step, action) => successful(base.agent(key, 'act', { task_id: packet.task.id, step, action, model: 'test-reader' }));
    if (row.condition === 'full') {
      const quote = await move(1, { kind: 'quote', offer_id: 'cloud-a', quantity: 1 });
      await move(2, { kind: 'commit', quote_id: quote.observation.quote_id, idempotency_key: 'trial', confirm: true });
    } else await move(1, { kind: 'finish', note: '這次先不買。' });
  }
  const { branches: done, reports: [report] } = await base.must('GET', path + '/snapshots');
  assert.equal(report.comparison_id, plan.comparison_id);
  assert.equal(report.completed, 2);
  assert.equal(report.rows.length, 3);
  assert.equal(report.controls.budget, 13);
  assert.ok(report.limitations.includes('incomplete'));
  assert.equal(report.rows.find((row) => row.condition === 'baseline').observation, null);
  assert.doesNotMatch(JSON.stringify(report), /澄|舊描述|週末|聽眾|memory|不買|採購對照|key_id/);
  const results = Object.fromEntries(done.map((branch) => [branch.condition, branch.observation]));
  assert.deepEqual(results.full, { first: 'quote', steps: 2, spent: 13, orders: 1, refusals: 0, ended: 'step_limit', forced: false });
  assert.deepEqual(results.no_preferences, { first: 'finish', steps: 1, spent: 0, orders: 0, refusals: 0, ended: 'finished', forced: false });
  assert.equal(results.baseline, null);
  assert.deepEqual(await detail(), original);
  const backup = await base.must('GET', '/api/aeon/export');
  const altered = structuredClone(backup);
  altered.tables.research_copies[0].comparison_id = null;
  await reprint(altered);
  assert.equal((await base.admin('POST', '/api/aeon/import', { replace: true, backup: altered })).status, 422);
  await base.must('POST', '/api/aeon/import', { replace: true, backup });
  assert.deepEqual((await base.must('GET', path + '/snapshots')).branches, done);
});

test('research results flag mixed tools and any unreported step, even if the last answers all match', async (t) => {
  const { base, id, snapshot } = await sample(t);
  const path = `/api/residents/${id}`;
  const options = { snapshot_id: snapshot.id, seed: 61, config: { max_steps: 3, goal: '不公開的採購目標' } };
  const trial = async (missing) => {
    const { worlds, comparison_id } = await base.must('POST', path + '/comparisons', options);
    for (const { world_id, condition } of worlds) {
      await base.must('POST', `/api/worlds/${world_id}/start`);
      const key = await base.key({ type: 'world', world_id });
      const { task } = await successful(base.agent(key, 'next'));
      const step = (n, kind, model, client) => successful(base.agent(key, 'act', { task_id: task.id, step: n, action: { kind }, model, client }));
      await step(1, 'catalog', missing && condition === 'baseline' ? undefined : 'same', missing && condition === 'full' ? 'second' : 'first');
      await step(2, 'finish', 'same', 'first');
    }
    const { reports } = await base.must('GET', path + '/snapshots');
    return reports.find((row) => row.comparison_id === comparison_id);
  };
  const partial = await trial(true);
  assert.equal(partial.completed, 3);
  assert.deepEqual(partial.limitations.toSorted(), ['mixed_clients', 'unreported']);
  assert.equal(partial.rows.find((r) => r.condition === 'baseline').steps[0].model, null);
  assert.doesNotMatch(JSON.stringify(partial), /不公開|居民|舊描述|週末|memory_version|key_id/);
  const matched = await trial(false);
  assert.deepEqual(matched.limitations, []);
  assert.equal(matched.rows.length, 3);
  assert.ok(matched.rows.every((row) => row.steps.length === 2));
});

test('immutable samples, independent memory, approval, rejection, tidying and totals for isolated subjects', async (t) => {
  const { id, base, world, detail, a } = await sample(t);
  const own = () => base.must('GET', `/api/residents/${id}`);
  const full = await world('full');
  assert.notEqual(full.copy, id);
  assert.equal(full.packet.you.life.preferences[0].support, 1);
  assert.equal(full.packet.you.memory.items[0].text, '週末有人值班。');
  assert.equal((await base.agent(await base.key(), 'next')).body.task, null);
  await a.read(await successful(a.next()), 'later', 'route');
  const original = `/api/residents/${id}`;
  await base.must('PATCH', original, { name: '新名字', persona: '新個性', core: { role: '講者' } });
  await base.must('POST', original + '/memory/reset', {});
  const before = await own();
  const life = (await detail()).life;
  const { you, task } = await successful(full.call('next'));
  assert.deepEqual([you.name, you.persona, you.core.role, you.life.open_question, you.life.preferences[0].counter], ['澄', '舊描述', '聽眾', '明天呢？', 0]);
  const action = () => full.call('act', { task_id: task.id, action: { kind: 'pass' } });
  await successful(action());
  assert.equal((await successful(action())).replayed, true);
  const suggest = (text) => successful(full.call('lesson', { task_id: task.id, text }));
  assert.equal((await suggest('看過一次。')).status, 'approved');
  const pending = await suggest('每一回合都要先問。');
  assert.equal(pending.status, 'pending');
  const { lessons: queue } = await base.must('GET', '/api/lessons?status=pending');
  const waiting = queue.find((lesson) => lesson.id === pending.lesson_id);
  assert.equal(waiting.research, true);
  assert.equal(waiting.resident_name, '澄');
  assert.equal(waiting.resident_status, 'active');
  const { lessons: own_lessons, residents: [row] } = await base.must('GET', '/api/residents');
  assert.deepEqual([own_lessons, row.tasks_done, Math.max(...row.days)], [{ pending: 0, approved: 1, rejected: 0 }, 0, 0]);
  await base.must('POST', `/api/lessons/${pending.lesson_id}/review`, { decision: 'approve', text: '先問過一次。' });
  await base.must('POST', `/api/worlds/${full.world.id}/open-round`, {});
  const next = await successful(full.call('next'));
  assert.equal(next.you.memory.items.length, 3);
  await successful(full.call('act', { task_id: next.task.id, action: { kind: 'pass' } }));
  const late = await successful(full.call('lesson', { task_id: next.task.id, text: '以後每次都要研究。' }));
  await base.must('POST', `/api/worlds/${full.world.id}/finish`, {});
  await base.must('POST', `/api/lessons/${late.lesson_id}/review`, { decision: 'approve', text: '曾經比較過。' });
  const { memory: { id: head } } = await base.must('GET', `/api/residents/${full.copy}`);
  await base.must('POST', `/api/residents/${full.copy}/memory/edit`, { items: [{ text: '只留在實驗' }], base: head });
  assert.equal((await base.must('GET', `/api/residents/${full.copy}`)).memory.items[0].text, '只留在實驗');
  assert.deepEqual(await own(), before);
  assert.deepEqual((await detail()).life, life);
  assert.deepEqual((await base.must('GET', '/api/residents')).residents.map((r) => r.id), [id]);
  assert.equal((await base.must('GET', '/api/overview')).counts.residents, 1);
  const { branches } = await base.must('GET', original + '/snapshots');
  assert.deepEqual([branches[0].resident_id, branches[0].memory_count], [full.copy, 1]);
  const record = await base.must('GET', `/api/worlds/${full.world.id}/export`);
  assert.equal((await base.must('POST', '/api/verify', record)).ok, true);
});

test('one snapshot supplies matched controls even after the source changes, with optional no-learning', async (t) => {
  const { base, id, world, snapshot } = await sample(t);
  await base.must('PATCH', `/api/residents/${id}`, { name: '新名字' });
  const noPrefs = await world('no_preferences');
  const baseline = await world('baseline', { template: 'freeform', config: { setting: '街角', roles: { [id]: '行人' } } }, false);
  assert.deepEqual(noPrefs.packet.you.life.preferences, []);
  const shown = (study) => base.must('GET', `/api/tasks/${study.packet.task.id}/prompt`).then((data) => data.prompt);
  assert.match(await shown(noPrefs), /明天呢？/);
  assert.doesNotMatch(await shown(baseline), /明天呢？|可以在同一個 JSON 物件裡多加/);
  assert.match(noPrefs.packet.you.life.evidence[0].observed, /週末/);
  assert.equal(noPrefs.packet.you.memory.items.length, 1);
  assert.equal(baseline.packet.you.name, snapshot.profile.name);
  assert.equal(baseline.packet.view.your_role, '行人');
  assert.deepEqual(baseline.packet.you.memory.items, []);
  assert.equal(baseline.packet.you.life, undefined);
  await successful(baseline.call('act', { task_id: baseline.packet.task.id, action: { kind: 'pass' } }));
  assert.equal((await baseline.call('lesson', { text: '不能寫進去' })).body.error.code, 'learning_off');
  assert.equal((await base.admin('POST', `/api/residents/${baseline.copy}/memory/reset`, {})).body.error.code, 'learning_off');
  assert.equal((await base.admin('POST', '/api/life', { residents: [baseline.copy], enabled: true })).body.error.code, 'copy_only');
  assert.equal((await base.admin('PATCH', `/api/residents/${noPrefs.copy}`, { name: '改名' })).status, 409);
  assert.equal((await base.admin('POST', `/api/residents/${id}/snapshots`, { revision: 0 })).status, 409);
});

test('taking out preferences takes out imported ones too, and the report says what the groups really had', async (t) => {
  const base = openBase(t);
  const people = [
    { name: '甲', preferences: ['寧可多花錢也要快'], training: ['手續費要算進去'] },
    { name: '乙', training: ['手續費要算進去'] }, { name: '丙' },
  ];
  const { members } = await base.must('POST', '/api/eras/living/import', { version: 1, profiles: people });
  const study = async ({ id }) => {
    const { memory } = await base.must('GET', `/api/residents/${id}`);
    // Rewording a memory does not make it a different one.
    if (memory.items[0]) await base.must('POST', `/api/residents/${id}/memory/change`, { id: memory.items[0].id, text: `${memory.items[0].text}。`, importance: 9 });
    const { snapshot } = await base.must('POST', `/api/residents/${id}/snapshots`, {});
    await base.must('POST', `/api/residents/${id}/comparisons`, { snapshot_id: snapshot.id, name: '對照', config: { budget: 13, max_steps: 2 }, seed: 5 });
    const { snapshots: [{ contents }], branches, reports: [report] } = await base.must('GET', `/api/residents/${id}/snapshots`);
    const memories = {};
    for (const { condition, resident_id: copy } of branches) memories[condition] = (await base.must('GET', `/api/residents/${copy}`)).memory.items.map(({ text }) => text);
    assert.deepEqual(report.limitations, [...contents.same, ...(contents.empty_life_only ? ['empty_life_only'] : []), 'incomplete']);
    return { memories, contents, removed: report.removed };
  };
  assert.deepEqual(await study(members[0]), {
    memories: { full: ['寧可多花錢也要快。', '手續費要算進去'], no_preferences: ['手續費要算進去'], baseline: [] },
    contents: { memories: 2, chosen: 0, imported: 1, same: [] }, removed: { chosen: 0, imported: 1 },
  });
  assert.deepEqual((await study(members[1])).contents.same, ['same_without_preferences']);
  const { contents } = await study(members[2]);
  assert.deepEqual(contents.same, ['same_without_preferences']);
  assert.equal(contents.empty_life_only, true);
});

// As the program made them before imported preferences were taken out as well: the middle group still has them.
async function madeEarlier(t, profile) {
  const base = openBase(t);
  const { members: [{ id }] } = await base.must('POST', '/api/eras/living/import', { version: 1, profiles: [profile] });
  const { snapshot } = await base.must('POST', `/api/residents/${id}/snapshots`, {});
  const { worlds } = await base.must('POST', `/api/residents/${id}/comparisons`, { snapshot_id: snapshot.id, name: '對照', config: { budget: 13, max_steps: 2 }, seed: 5 });
  const copies = await base.store.list('research_copies', { where: { world_id: { in: worlds.map((world) => world.world_id) } } });
  const [full, without] = ['full', 'no_preferences'].map((condition) => copies.find((copy) => copy.condition === condition).resident_id);
  const { items } = await base.store.get('memory_versions', { resident_id: full, seq: 1 });
  const row = await base.store.get('memory_versions', { resident_id: without, seq: 1 });
  await base.store.commit([{ op: 'delete', table: 'memory_versions', where: { id: row.id } }, { op: 'insert', table: 'memory_versions', row: { ...row, items } }]);
  const given = {};
  for (const { world_id: world, condition } of worlds) {
    await base.must('POST', `/api/worlds/${world}/start`, {});
    const { body: { you } } = await base.agent(await base.key({ type: 'world', world_id: world }), 'next');
    given[condition] = you.memory.items.map(({ text }) => text);
  }
  const { reports: [report] } = await base.must('GET', `/api/residents/${id}/snapshots`);
  return { given, removed: report.removed, limitations: report.limitations };
}

test('a comparison made while imported preferences were still left in names the groups that really got the same', async (t) => {
  const only = await madeEarlier(t, { name: '甲', preferences: ['寧可多花錢也要快'] });
  assert.deepEqual(only.given, { full: ['寧可多花錢也要快'], no_preferences: ['寧可多花錢也要快'], baseline: [] });
  assert.deepEqual([only.removed, only.limitations], [{ chosen: 0, imported: 0 }, ['same_without_preferences', 'imported_left', 'incomplete']]);

  const both = await madeEarlier(t, { name: '乙', preferences: ['寧可多花錢也要快'], training: ['手續費要算進去'] });
  assert.deepEqual(both.given.full, both.given.no_preferences);
  assert.deepEqual(both.limitations, ['same_without_preferences', 'imported_left', 'incomplete']);
});

test('a copy that starts with a full memory asks nobody to tidy it, because nobody can', async (t) => {
  const base = openBase(t);
  await base.must('POST', '/api/aeon/settings', { memory_limit: 5 });
  const { members: [{ id }] } = await base.must('POST', '/api/eras/living/import', { version: 1, profiles: [{ name: '甲', training: ['一', '二', '三', '四', '五'] }] });
  const { snapshot } = await base.must('POST', `/api/residents/${id}/snapshots`, {});
  await base.must('POST', `/api/residents/${id}/comparisons`, { snapshot_id: snapshot.id, name: '對照', seed: 5 });
  const { attention } = await base.must('GET', '/api/home');
  assert.deepEqual(attention.items.filter(({ kind }) => kind === 'memory_full').map((item) => item.target_id), [id]);
});
test('no_preferences and baseline report the extra life section when neither receives any experience', async (t) => {
  const base = openBase(t);
  const { members: [{ id }] } = await base.must('POST', '/api/eras/living/import', {
    version: 1, profiles: [{ name: '冬', preferences: ['偏好最低總價'] }],
  });
  const path = '/api/residents/' + id;
  const { snapshot } = await base.must('POST', path + '/snapshots', {});
  const { worlds } = await base.must('POST', path + '/comparisons', { snapshot_id: snapshot.id, seed: 5 });
  const input = async (group) => {
    const { world_id } = worlds.find(({ condition }) => condition === group);
    await base.must('POST', '/api/worlds/' + world_id + '/start', {});
    const key = await base.key({ type: 'world', world_id });
    const { task, you } = await successful(base.agent(key, 'next'));
    const { prompt } = await base.must('GET', '/api/tasks/' + task.id + '/prompt');
    assert.deepEqual(you.memory.items, []);
    assert.doesNotMatch(prompt, /偏好最低總價/);
    return { life: you.life, prompt };
  };
  const without = await input('no_preferences');
  const baseline = await input('baseline');
  assert.deepEqual(without.life.preferences, []);
  assert.deepEqual(without.life.evidence, []);
  assert.match(without.prompt, /## 這位居民最近的生活/);
  assert.equal(baseline.life, undefined);
  assert.doesNotMatch(baseline.prompt, /## 這位居民最近的生活/);
  const { snapshots: [{ contents }], reports: [report] } = await base.must('GET', path + '/snapshots');
  assert.deepEqual(contents.same, []);
  assert.equal(contents.empty_life_only, true);
  assert.deepEqual(report.limitations, ['empty_life_only', 'incomplete']);
});
