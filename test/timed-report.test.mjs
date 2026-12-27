import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explorationReport } from '../src/core/exploration-report.mjs';
import { controlExploration, createExploration, sessionFor } from '../src/core/exploration.mjs';
import { connect } from '../src/core/keys.mjs';
import { AEON_LOG, isoTime, transact } from '../src/core/tx.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { connection, identify, successful } from './life-helpers.mjs';

async function scene(base, ids, client = 'witness', scope = ids) {
  const { key: { id }, secret } = await base.must('POST', '/api/keys', { label: client, scope: { type: 'life_web', resident_ids: scope } });
  const session = { id, resident_ids: ids, started_at: isoTime(base.clock.now), ends_at: isoTime(base.clock.now + 600_000) };
  return visit(base, session, secret, client);
}

async function timedScene(base, ids, client, options = {}) {
  const { session, code } = await createExploration(base.ctx, { resident_ids: ids, minutes: 10, ...options });
  const { key } = await connect(base.ctx, { code }, client);
  return visit(base, session, key, client);
}

function visit(base, session, secret, client) {
  const action = connection(base, secret, client, { capabilities: session.search ? ['search'] : ['web'] });
  return { ...action, session, nextFor: (resident_id) => successful(action.next({ resident_id })) };
}

async function residents(base, count) {
  const ids = await addResidents(base.ctx, count);
  await base.must('POST', '/api/life', { residents: ids, enabled: true, grant: 25, web_sources: ['https://www.iana.org/domains/reserved'] });
  return ids;
}

const web = { kind: 'web', source: 'https://www.iana.org/domains/reserved' };

async function close(base, session) {
  const [last] = await base.store.list('events', { where: { world_id: AEON_LOG }, order: '-seq', limit: 1 });
  return { ...session, ended_at: isoTime(base.clock.now), cutoff_seq: last.seq };
}

test('exploration report uses scoped saved choices, differentiates results, and omits private profiles', async (t) => {
  const base = openBase(t);
  const [a, b, c, d, outside] = await residents(base, 5);
  const run = await scene(base, [a, b, c, d], 'witness', [a, b, c, d, outside]);
  const first = await run.nextFor(a);
  const found = await run.read(first, 'first', 'tide', { open_question: '還少哪一天？', goal: { action: 'set', text: '補齊水位資料' }, lesson: { text: '水位缺少第三天' } });
  const again = await run.nextFor(a);
  await run.read(again, 'second', 'tide');
  const third = await run.nextFor(a);
  await run.read(third, 'unavailable', null, { outcome: 'unavailable' }, web);
  const fourth = await run.nextFor(a);
  await run.read(fourth, 'reported', null, { observed: '我看見一份資料。', fetched_at: isoTime(base.clock.now) }, web);
  const fifth = await run.nextFor(a);
  await successful(run.prepare(fifth, 'pending', 'bank'));
  const second = await run.nextFor(b);
  await run.read(second, 'rest', null, {}, { kind: 'rest', minutes: 15 });
  const stray = await run.nextFor(outside);
  await run.read(stray, 'stray', 'roster', { open_question: '未列在場次範圍' });
  const report = await explorationReport(base.ctx, await close(base, run.session));
  assert.deepEqual([report.confirmed, report.pending, report.failed, report.unverified, report.review, report.participated, report.model_usage], [3, 1, 1, 1, 1, 2, null]);
  const [mine, rest, untouched, other] = report.people;
  assert.deepEqual([mine.id, rest.id, untouched.id, other.id], [a, b, c, d]);
  assert.equal(mine.question, '還少哪一天？');
  assert.equal(mine.goal, '補齊水位資料');
  assert.equal(rest.state, 'resting');
  assert.equal(untouched.state, 'not_reached');
  assert.equal(mine.revisits[0].count, 2);
  const lesson = mine.actions.find(({ action_id }) => action_id === 'first').lesson;
  assert.deepEqual([lesson.id, lesson.status, lesson.text, lesson.memory_text], [found.lesson.id, 'pending', '水位缺少第三天', null]);
  const reportText = JSON.stringify(report);
  assert.doesNotMatch(reportText, /測試用的居民|未列在場次範圍/);
  const step = mine.actions.find(({ action_id }) => action_id === 'reported');
  assert.equal(step.outcome, 'unverified');
  assert.equal(step.summary, '我看見一份資料。');
  assert.equal(step.model, 'witness-model');
  assert.equal(step.client, 'witness');
  assert.equal((await base.store.get('events', { world_id: AEON_LOG, seq: step.seq })).kind, 'life_committed');
});

test('a new scene may confirm an inherited step without changing its original report', async (t) => {
  const base = openBase(t);
  const [id] = await residents(base, 1);
  const before = await timedScene(base, [id], 'before');
  const person = await before.nextFor(id);
  await successful(before.prepare(person, 'inherited', 'roster', { intent: '第一場保留的問題' }));
  const ended = await controlExploration(base.ctx, before.session.id, 'stop');
  const original = await explorationReport(base.ctx, ended);
  const later = await timedScene(base, [id], 'later');
  const next = await later.nextFor(id);
  const pending = await successful(later.call('prepare', { ...identify(next), action_id: 'inherited', resume: true }));
  await successful(later.commit(pending, { open_question: '另一場才有結果', lesson: { text: '新的核對確認仍需查平日寄放。' } }));
  assert.deepEqual(await explorationReport(base.ctx, ended), original);
  assert.equal(original.pending, 1);
  const latest = await controlExploration(base.ctx, later.session.id, 'stop');
  const followup = await explorationReport(base.ctx, latest);
  assert.equal(followup.confirmed, 0);
  assert.equal(followup.participated, 1);
  const [recheck] = followup.people[0].rechecks;
  assert.equal(recheck.action_id, 'inherited');
  assert.equal(recheck.outcome, 'confirmed');
  assert.equal(recheck.from, before.session.id);
  assert.ok(recheck.check_seq < recheck.seq);
  assert.equal(recheck.lesson.text, '新的核對確認仍需查平日寄放。');
  assert.equal(followup.people[0].outcomes.lessons.pending, 1);
  assert.doesNotMatch(JSON.stringify(followup), /第一場保留的問題/);

  const backup = await base.must('GET', '/api/aeon/export');
  const restored = openBase(t);
  await restored.must('POST', '/api/aeon/import', { backup, replace: true });
  assert.equal(await restored.store.count('keys'), 0);
  const restoredSession = await sessionFor(restored.ctx, ended.id);
  assert.deepEqual(await explorationReport(restored.ctx, restoredSession), original);
});

test('lesson review status is evaluated at settlement even when timestamps are equal', async (t) => {
  const base = openBase(t);
  const [id] = await residents(base, 1);
  const run = await scene(base, [id]);
  const { lesson: { id: lesson } } = await run.read(await run.nextFor(id), 'read', 'library', { lesson: { text: '側門在雨天關閉' } });
  const review = (input) => base.must('POST', `/api/lessons/${lesson}/review`, input);
  await review({ decision: 'reject' });
  const ended = await close(base, run.session);
  const initial = await explorationReport(base.ctx, ended);
  assert.equal(initial.review, 0);
  const rejected = initial.people[0].actions[0].lesson;
  assert.deepEqual([rejected.id, rejected.status, rejected.text, rejected.memory_text], [lesson, 'rejected', '側門在雨天關閉', null]);
  await review({ decision: 'approve', seen: 'rejected', text: '場次結束後才寫入的內容' });
  assert.deepEqual(await explorationReport(base.ctx, ended), initial);
});

test('resident outcomes separate instructions, saved notes, and memory writes from reading alone', async (t) => {
  const base = openBase(t);
  const [id, free] = await residents(base, 2);
  const previous = await timedScene(base, [id], 'earlier', { reading_hint: '舊版共同閱讀方向' });
  const saveNote = async (run, action, title, text) => run.read(await run.nextFor(id), action, null, {}, { kind: 'discover', tool: { action: 'note', title, text } });
  await saveNote(previous, 'earlier-note', '私密潮位舊標題', '先前場次的私人筆記正文');
  const earlier = await controlExploration(base.ctx, previous.session.id, 'stop');
  assert.equal((await explorationReport(base.ctx, earlier)).reading_hint, '舊版共同閱讀方向');
  base.clock.minutes(1);
  const instruction = '整理潮位資料並留下疑問。';
  const run = await timedScene(base, [id, free], 'current', { instructions: { [id]: instruction } });
  const index = await run.read(await run.nextFor(id), 'index', null, {}, { kind: 'discover', tool: { action: 'index', query: '潮位' } });
  assert.ok(index.discovery.hits.some((hit) => hit.kind === 'private'));
  await saveNote(run, 'own-note', '本場水位筆記', '把兩天的早晚水位分組，第三天的記錄還缺。');
  const { lesson } = await run.read(await run.nextFor(id), 'lesson', 'tide', { open_question: '下游也有同樣變化嗎？', lesson: { text: '早晚讀數要分開比較。' } });
  const approved = await base.must('POST', `/api/lessons/${lesson.id}/review`, { decision: 'approve', text: '同一時段的讀數才可直接比較。' });
  await run.read(await run.nextFor(free), 'read-alone', 'bank');
  const ended = await controlExploration(base.ctx, run.session.id, 'stop');
  const report = await explorationReport(base.ctx, ended);
  const [mine, other] = report.people;
  assert.equal(report.reading_hint, '');
  assert.equal(mine.instruction, instruction);
  assert.equal(other.instruction, '');
  assert.equal(mine.question, '下游也有同樣變化嗎？');
  assert.deepEqual(mine.outcomes, { readings: 1, notes: 1, lessons: { approved: 1, pending: 0, rejected: 0 } });
  assert.deepEqual(other.outcomes, { readings: 1, notes: 0, lessons: { approved: 0, pending: 0, rejected: 0 } });
  const produced = mine.actions.find(({ action_id }) => action_id === 'own-note');
  assert.equal(produced.note.text, '把兩天的早晚水位分組，第三天的記錄還缺。');
  const recorded = mine.actions.find(({ action_id }) => action_id === 'lesson').lesson;
  assert.equal(recorded.text, '早晚讀數要分開比較。');
  assert.equal(recorded.memory_text, '同一時段的讀數才可直接比較。');
  assert.equal(recorded.version_id, approved.lesson.version_id);
  assert.ok(recorded.review_seq > 0);
  assert.doesNotMatch(JSON.stringify(report), /先前場次的私人筆記正文|私密潮位舊標題/);
});

test('a long series of notes cannot bury the resident’s only lesson in a short report', async (t) => {
  const base = openBase(t);
  const [id] = await residents(base, 1);
  const run = await timedScene(base, [id], 'field-notes', { time_first: true });
  const text = '第三天前後的水位不可直接比較。';
  await run.read(await run.nextFor(id), 'lesson', 'tide', { lesson: { text } });
  for (let i = 1; i <= 11; i += 1) {
    const tool = { action: 'note', title: '比較項目', text: '待查水位 ' + i };
    await run.read(await run.nextFor(id), 'note-' + i, null, {}, { kind: 'discover', tool });
  }
  const ended = await controlExploration(base.ctx, run.session.id, 'stop');
  const [person] = (await explorationReport(base.ctx, ended)).people;
  assert.equal(person.outcomes.notes, 11);
  assert.equal(person.actions.length, 10);
  assert.equal(person.actions.at(-1).note.text, '待查水位 11');
  assert.equal(person.actions[0].lesson?.text, text);
});

test('long resident histories keep exact report counts and retain the outstanding evidence', async (t) => {
  const base = openBase(t);
  const [id] = await residents(base, 1);
  const run = await scene(base, [id]);
  const first = await run.nextFor(id);
  await run.read(first, 'to-review', 'roster', { open_question: '平日怎麼寄放？', lesson: { text: '還需要核對平日寄放方式' } });
  for (let index = 0; index < 10; index += 1) {
    await run.read(await run.nextFor(id), `read-${index}`, 'roster');
  }
  await successful(run.prepare(await run.nextFor(id), 'to-check', 'dropbox'));
  const report = await explorationReport(base.ctx, await close(base, run.session));
  const [person] = report.people;
  assert.deepEqual([report.confirmed, report.pending, report.review, report.omitted], [11, 1, 1, 2]);
  assert.equal(person.question, '平日怎麼寄放？');
  assert.equal(person.revisits[0].count, 11);
  assert.equal(person.actions.length, 10);
  assert.equal(person.actions[0].action_id, 'to-review');
  assert.equal(person.actions.at(-1).action_id, 'to-check');
});

async function saveDiscovery(base, session, sequence, { action, result, commit = true, exposure, directed = false, tool = {} }) {
  const [resident_id] = session.resident_ids;
  const id = `test-step-${sequence}`;
  const action_id = `discovery-${sequence}`;
  const proof = { resident_id, step_id: id, action_id, action };
  const actor = { kind: 'key', id: session.id };
  await transact(base.ctx, async (tx) => {
    const decision = { kind: 'discover', tool: { action, ...tool }, intent: '想核對水位週期', directed, exposure, origin: { exploration: session.id } };
    const discovery = result && { ...result, action, fetched_at: tx.at, key_id: session.id };
    const outcome = ['failed', 'unknown'].includes(discovery?.status) ? 'unavailable' : 'ok';
    const saved = commit && { result: { outcome, discovery }, committed_at: tx.at };
    tx.insert('life_actions', { id, resident_id, action_id, seq: sequence, author: session.id, decision, generation: 1, prepared_at: tx.at,
      attempts: 1, last_attempt_at: tx.at, published: false, ...saved });
    tx.event(AEON_LOG, { kind: 'life_prepared', actor, data: proof });
    if (['search', 'open'].includes(action)) {
      tx.event(AEON_LOG, { kind: 'discovery_started', actor, data: proof });
      if (discovery) tx.event(AEON_LOG, { kind: 'discovery_finished', actor, data: { ...proof, discovery } });
    }
    if (commit) tx.event(AEON_LOG, { kind: 'life_committed', actor, data: { ...proof, outcome } });
    else if (discovery) tx.insert('settings', { key: `discovery:${resident_id}:${id}`, value: discovery });
  });
}

test('search summaries, cache-backed reading, and outstanding requests retain distinct evidence', async (t) => {
  const base = openBase(t);
  const [id] = await residents(base, 1);
  const start = isoTime(base.clock.now);
  const session = { id: 'timed_evidence', started_at: start, resident_ids: [id], search: true, fixed: false, web_limit: 5, social: true, compute: true };
  const hit = { result_id: 'result-1', url: 'https://www.iana.org/domains/reserved', title: '潮位觀測', date: '2026-12-25' };
  const exposure = { tools: ['index', 'search', 'open'], topics: ['water'], results: [hit.result_id], people: [], works: [], threads: [] };
  const indexHit = { id: 'water', title: '水文與週期', kind: 'article', date: '2026-12-28', text: '索引細節只留作品' };
  await saveDiscovery(base, session, 1, { action: 'index', result: { status: 'ok', query: '潮位', matched: true, hits: [indexHit] }, exposure });
  await saveDiscovery(base, session, 3, { action: 'search', result: { status: 'ok', query: '潮位週期', cache: false, language: 'zh', results: [{ ...hit, summary: '網站摘要' }] }, exposure });
  await saveDiscovery(base, session, 5, { action: 'open', result: { ...hit, status: 'ok', cache: true, language: 'zh', text: '私人留存的完整頁面' }, exposure });
  await saveDiscovery(base, session, 7, { action: 'search', result: { status: 'failed', query: '第三天潮位' }, commit: false });
  await saveDiscovery(base, session, 9, { action: 'open', commit: false });
  await saveDiscovery(base, session, 11, { action: 'compute', tool: { title: '計算水位週期' },
    result: { status: 'ok', work_id: 'numerical-work', summary: '已完成平均值運算', output: '私人運算輸出' } });
  await saveDiscovery(base, session, 13, { action: 'reply', tool: { thread: 'previous-invite', answer: 'accept' },
    result: { status: 'ok', thread: 'previous-invite', thread_status: 'accepted', summary: '已接受邀請' } });
  await saveDiscovery(base, session, 15, { action: 'search', result: { status: 'unknown', query: '下游水位' } });
  const ended = await close(base, session);
  const report = await explorationReport(base.ctx, ended);
  assert.deepEqual(report.usage, { index_queries: 1, fixed_page_requests: 0, searches: 3, page_requests: 2, pages_read: 1, cache_hits: 1,
    web_failures: 1, web_pending: 3, computations: 1, social_actions: 1 });
  assert.deepEqual(report.capabilities.search, { allowed: true, connected: true, used: 5 });
  assert.equal(report.unverified, 1);
  assert.equal(report.capabilities.fixed.allowed, false);
  const trace = report.people[0].actions;
  const acts = trace.map(({ discovery }) => discovery);
  assert.deepEqual(acts.map(({ coverage }) => coverage), ['index', 'summary', 'body', null, null, 'local', 'local', null]);
  assert.deepEqual(acts[0].results[0], { result_id: 'water', title: '水文與週期', kind: 'article', date: '2026-12-28', url: null, summary: '' });
  assert.equal(acts[1].results[0].summary, '網站摘要');
  assert.ok(acts[2].evidence_seq > acts[2].started_seq);
  assert.deepEqual(acts[2].source, hit);
  assert.equal(acts[2].fetched_at, start);
  assert.deepEqual(trace[2].exposure, exposure);
  assert.equal(trace[2].topics[0].title, '水文與週期');
  assert.equal(acts[5].work_id, 'numerical-work');
  assert.equal(acts[5].title, '計算水位週期');
  assert.deepEqual([trace[6].selection, acts[6].thread, acts[6].answer], ['reply', 'previous-invite', 'accept']);
  assert.doesNotMatch(JSON.stringify(report), /私人留存的完整頁面|索引細節只留作品|私人運算輸出/);
  await base.store.commit([{ op: 'delete', table: 'settings', where: { key: `discovery:${id}:test-step-7` } }]);
  const delayed = { ...hit, action: 'open', status: 'ok', fetched_at: start, key_id: session.id };
  await transact(base.ctx, async (tx) => {
    tx.insert('settings', { key: `discovery:${id}:test-step-9`, value: delayed });
    tx.event(AEON_LOG, { kind: 'discovery_finished', actor: { kind: 'key', id: session.id },
      data: { resident_id: id, step_id: 'test-step-9', action_id: 'discovery-9', discovery: delayed } });
  });
  assert.deepEqual(await explorationReport(base.ctx, ended), report);
});

test('a real prepared search appears in the admin report even if the executor never submits it', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  let requests = 0;
  base.ctx.fetcher = async () => {
    requests += 1;
    const result = { pageid: 123, title: '海潮', ns: 0, timestamp: '2026-05-01T10:00:00Z', snippet: '可追溯的搜尋摘要' };
    return Response.json({ query: { search: [result] } });
  };
  const run = await timedScene(base, [id], 'searching', { search: true, web_limit: 2, grant: 3 });
  const prepared = await successful(run.prepare(await run.nextFor(id), 'search-first', undefined, { kind: 'discover', tool: { action: 'search', query: '潮位' } }));
  assert.equal(prepared.discovery.results.length, 1);
  await controlExploration(base.ctx, run.session.id, 'stop');
  const { report } = await base.must('GET', `/api/explorations/${run.session.id}`);
  assert.equal(requests, 1);
  assert.equal(report.participated, 1);
  const [lookup] = report.people[0].actions;
  assert.equal(lookup.outcome, 'pending');
  assert.equal(lookup.discovery.coverage, 'summary');
  assert.equal(lookup.discovery.results[0].summary, '可追溯的搜尋摘要');
  assert.equal(report.usage.searches, 1);
  assert.equal(report.usage.web_pending, 1);
  const { id: stepId } = await base.store.get('life_actions', { resident_id: id, action_id: 'search-first' });
  await base.store.commit([{ op: 'delete', table: 'settings', where: { key: `discovery:${id}:${stepId}` } }]);
  const restored = await base.must('GET', `/api/explorations/${run.session.id}`);
  assert.deepEqual(restored.report, report);
});

test('the report keeps successful numeric outputs small and leaves calculation inputs in the step record', async (t) => {
  const base = openBase(t);
  const [id] = await residents(base, 1);
  const run = await timedScene(base, [id], 'calculator', { compute: true });
  const calculate = async (action, data, program) => run.read(await run.nextFor(id), action, null, {},
    { kind: 'discover', tool: { action: 'compute', title: '比較觀測值', data, program } });
  await calculate('zero', [5], 'subtract 5\nsum');
  await calculate('series', Array.from({ length: 30 }, (_, i) => i + 90), 'subtract 90');
  await calculate('stats', [12, 36], 'stats');
  const session = await controlExploration(base.ctx, run.session.id, 'stop');
  const { people: [{ actions }] } = await explorationReport(base.ctx, session);
  assert.equal(actions[0].discovery.output, 0);
  assert.equal(actions[1].discovery.output.length, 12);
  assert.equal(actions[1].discovery.output_omitted, 18);
  assert.deepEqual(actions[2].discovery.output, { count: 2, sum: 48, mean: 24, min: 12, max: 36 });
  assert.ok(actions.every(({ discovery }) => !Object.hasOwn(discovery, 'data') && !Object.hasOwn(discovery, 'program')));
});

test('a repeated self-chosen search cites the earlier step without copying another choice', async (t) => {
  const base = openBase(t);
  const [id] = await residents(base, 1);
  const start = isoTime(base.clock.now);
  const earlier = { id: 'timed_original', started_at: start, resident_ids: [id], search: true };
  const success = (query) => ({ action: 'search', result: { status: 'ok', query, results: [] } });
  await saveDiscovery(base, earlier, 1, success('週末潮位'));
  await saveDiscovery(base, earlier, 3, { ...success('航班'), directed: true });
  base.clock.minutes(2);
  const current = { ...earlier, id: 'timed_following', started_at: isoTime(base.clock.now) };
  await saveDiscovery(base, current, 5, success('週末潮位'));
  await saveDiscovery(base, current, 7, success('航班'));
  const report = await explorationReport(base.ctx, await close(base, current));
  const [revisit] = report.people[0].revisits;
  assert.equal(report.people[0].revisits.length, 1);
  assert.equal(revisit.count, 2);
  assert.equal(revisit.kind, 'search');
  assert.equal(revisit.query, '週末潮位');
  assert.deepEqual(revisit.earlier, { id: 'test-step-1', step: 1, at: start, session_id: earlier.id });
});
