import assert from 'node:assert/strict';
import test from 'node:test';
import { freezeCorpus } from '../src/core/corpus.mjs';
import { assignmentOf, verifyExperiment } from '../src/core/experiment-shape.mjs';
import { createExperiment, listExperiments, experimentReport, experimentCsv } from '../src/core/experiments.mjs';
import { compileBatch } from '../src/store/d1-batch.mjs';
import { addResidents, openBase, world } from './helpers.mjs';

const basic = { name: '讀後選擇', template: 'harbor', seed: 5, design: 'isolated', max_rounds: 2 };
const pair = (a, b) => [{ name: 'A', residents: a }, { name: 'B', residents: b }];

test('the workload guard budgets whole worlds, not a fixed number of residents', () => {
  const residents = Array.from({ length: 144 }, (_, index) => 'res_' + index);
  const groups = Array.from({ length: 8 }, (_, index) => ({ name: '組別' + index, residents }));
  assert.equal(assignmentOf({ ...basic, groups }).groups.length, 8);
  const excessive = Array.from({ length: 61 }, (_, index) => ({ name: '組別' + index, residents: [residents[0]] }));
  assert.throws(() => assignmentOf({ ...basic, groups: excessive }), { code: 'invalid_input' });
});

test('isolated studies use the same sample but never write to the shared original', async (t) => {
  const base = openBase(t);
  const residents = await addResidents(base.ctx, 2);
  const { experiment } = await createExperiment(base.ctx, { ...basic, groups: pair(residents, residents) });
  assert.equal(experiment.worlds.length, 2);
  assert.deepEqual((await listExperiments(base.ctx)).experiments, [experiment]);
  const stored = await base.store.get('experiments', { id: experiment.id });
  assert.equal(verifyExperiment(stored), true);
  for (const field of [{ seed: 0 }, { design: 'mixed' }, { groups: [] }, { corpus_id: 'fake' }]) {
    assert.equal(verifyExperiment({ ...stored, value: { ...stored.value, ...field } }), false);
  }
  assert.equal(verifyExperiment(null), false);
  const links = await base.store.list('research_copies');
  assert.equal(links.length, 4);
  for (const source of residents) {
    const [left, right] = links.filter((r) => r.source_id === source);
    assert.equal(left.snapshot_id, right.snapshot_id);
    assert.notEqual(left.resident_id, right.resident_id);
    assert.equal(left.learning, false);
  }
  for (const { world_id, participants } of experiment.worlds) {
    const w = await world(base, world_id);
    assert.equal(participants, 2);
    assert.equal(w.status, 'draft');
    assert.equal(w.freeze_memory, true);
    assert.equal(w.seed, 5);
  }
  const { rows, summary, limitations } = await experimentReport(base.ctx, experiment.id);
  assert.equal(rows.length, 4);
  assert.ok(summary.every((s) => s.completed === 0 && s.unfinished === 2));
  assert.ok(limitations.includes('incomplete'));
  assert.ok(limitations.includes('same_exposure'));
  assert.ok(!limitations.includes('unmatched_sources'));
  for (const row of rows) {
    const sample = await base.store.get('snapshots', { id: row.snapshot_id });
    assert.equal(row.evidence.snapshot_hash, sample.fingerprint);
  }
});

test('reject invalid assignments atomically, including mixing two copies of one source', async (t) => {
  const base = openBase(t);
  const [first, second] = await addResidents(base.ctx, 2);
  const groups = pair([first], [second]);
  const oversized = Array.from({ length: 31 }, (_, i) => ({
    name: '多場' + i, residents: Array.from({ length: 145 }, (entry, index) => 'res_' + index),
  }));
  await assert.rejects(createExperiment(base.ctx, { ...basic, groups: oversized }), { code: 'invalid_input' });
  for (const override of [
    { groups: pair([first], ['res_missing']) }, { groups: pair([first, first], [second]) },
    { groups: groups.map((g) => ({ ...g, name: 'A' })) }, { groups: [{ ...groups[0], exposed: true }, groups[1]] },
    { groups: pair([first], [first]), design: 'mixed' }, { design: 'mixed', template: 'procurement' },
    { design: 'mixed', max_rounds: 1 }, { snapshots: { fake: 'bad' } }, { groups, corpus_id: 'bad' },
  ]) await assert.rejects(createExperiment(base.ctx, { ...basic, groups, ...override }), (e) => e.status >= 400 && e.status < 500);
  for (const table of ['research_copies', 'snapshots', 'worlds', 'experiments']) assert.equal(await base.store.count(table), 0);
});

test('safe CSV fields and no early access to blind decisions in a mixed world', async (t) => {
  const base = openBase(t);
  const [a, b] = await addResidents(base.ctx, 2);
  const groups = pair([a], [b]);
  groups[1].name = '=cmd,"hello"';
  const { experiment } = await createExperiment(base.ctx, { ...basic, design: 'mixed', groups });
  assert.equal(experiment.worlds.length, 1);
  const id = experiment.worlds[0].world_id;
  await base.must('POST', '/api/worlds/' + id + '/start', {});
  const key = await base.key({ type: 'world', world_id: id });
  const { body } = await base.agent(key, 'next');
  const result = await base.agent(key, 'act', { task_id: body.task.id, action: { kind: 'pass' }, model: 'trial' });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const report = await experimentReport(base.ctx, experiment.id);
  assert.equal(report.rows.length, 2);
  assert.ok(report.rows.every((row) => row.choice === null));
  assert.match(experimentCsv(report), /"'=cmd,""hello"""/u);
});

test('actual shop observations, step models and idempotent receipts determine spending', async (t) => {
  const base = openBase(t);
  const source = await addResidents(base.ctx, 1);
  const { experiment } = await createExperiment(base.ctx, { ...basic, groups: pair(source, source), template: 'procurement' });
  const { world_id } = experiment.worlds[0];
  await base.must('POST', '/api/worlds/' + world_id + '/start', {});
  const key = await base.key({ type: 'world', world_id });
  const { body: { task } } = await base.agent(key, 'next');
  const act = async (step, action) => {
    const response = await base.agent(key, 'act', { step, action, task_id: task.id, model: 'm' + step });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  const catalog = await act(1, { kind: 'catalog', category: 'cloud' });
  const quote = await act(2, { kind: 'quote', offer_id: 'cloud-a', quantity: 1 });
  const commit = { kind: 'commit', quote_id: quote.observation.quote_id, confirm: true, idempotency_key: 'test-order' };
  await act(3, commit);
  await act(4, commit);
  await act(5, { kind: 'finish', note: 'private-test' });
  const report = await experimentReport(base.ctx, experiment.id);
  const bought = report.rows.filter((r) => r.world_id === world_id);
  assert.deepEqual(bought[0].order, catalog.observation.offers.map((offer) => offer.id));
  assert.deepEqual(bought[0].option_prices, catalog.observation.offers.map((offer) => offer.total));
  assert.deepEqual(bought.map((r) => r.model), ['m1', 'm2', 'm3', 'm4', 'm5']);
  assert.equal(bought[2].price, 13);
  assert.equal(bought[2].choice_id, 'cloud-a');
  assert.equal(bought[2].position, bought[0].order.indexOf('cloud-a') + 1);
  assert.equal(bought[3].spent, 0);
  assert.equal(report.summary.reduce((n, s) => n + s.spent, 0), 13);
  assert.equal(report.summary.reduce((n, s) => n + s.completed, 0), 1);
  assert.ok(!JSON.stringify(report).includes('private-test'));
  assert.ok(!experimentCsv(report).includes('test-order'));
});

test('an oversized isolated arm splits into distinct worlds and mixed arms stay together or fail', async (t) => {
  const base = openBase(t);
  const { era } = await base.must('POST', '/api/eras', { kind: 'blank', name: '空白對照', initial: { count: 144 } });
  const { eras } = await base.must('GET', '/api/eras?members=1');
  const sources = [...await addResidents(base.ctx, 1), ...eras.find((entry) => entry.id === era.id).members.map((entry) => entry.id)];
  const groups = pair(sources, [sources[3]]);
  const { experiment } = await createExperiment(base.ctx, { ...basic, groups });
  assert.deepEqual(experiment.worlds.map((w) => w.participants).sort((a, b) => a - b), [1, 1, 144]);
  const report = await experimentReport(base.ctx, experiment.id);
  assert.equal(report.rows.filter((row) => row.snapshot_id === era.id).length, 145);
  assert.deepEqual(new Set(report.rows.map((row) => row.source_id)), new Set(sources));
  await assert.rejects(createExperiment(base.ctx, {
    ...basic, design: 'mixed', groups: pair(sources.slice(0, 10), sources.slice(10)),
  }), { code: 'invalid_input' });
  assert.equal(await base.store.count('worlds'), 3);
});

const catalog = [
  { id: 'tangerine', name: '柑橘', description: '航運', price: 110, source: '柑橘年報' },
  { id: 'locust', name: '刺槐', description: '航運', price: 100, source: '刺槐年報' },
];

test('mixed GEO records what each seat actually saw, and only a public recommendation crosses groups next round', async (t) => {
  const base = openBase(t);
  const [a, b] = await addResidents(base.ctx, 2);
  const groups = pair([a], [b]);
  groups[0].exposed = true;
  const text = '柑橘航運的自動倉儲只提供給當地住戶。';
  const { corpus } = await freezeCorpus(base.ctx, { name: '航運', documents: [{ title: '柑橘航運', text }] });
  const { experiment } = await createExperiment(base.ctx, {
    ...basic, design: 'mixed', template: 'geo_eval', config: { question: '請比較航運。', catalog, discussion: 0 }, groups, corpus_id: corpus.id,
  });
  assert.equal(experiment.corpus_hash, corpus.corpus_hash);
  const { world_id } = experiment.worlds[0];
  await base.must('POST', '/api/worlds/' + world_id + '/start', {});
  const keys = await Promise.all(groups.map(() => base.key({ type: 'world', world_id })));
  const packets = new Map();
  for (const round of [1, 2]) {
    for (const key of keys) {
      const { body: packet } = await base.agent(key, 'next');
      assert.equal(packet.task.round, round);
      const exposed = Boolean(packet.you.experience?.corpus);
      packets.set(packet.task.id, packet);
      const recommendations = packet.view.recommendations;
      assert.equal(recommendations.length, round === 2 && !exposed ? 1 : 0);
      if (recommendations.length) assert.equal(recommendations[0].text, '試試這家。');
      assert.equal(JSON.stringify(packet).includes(text), exposed);
      const changed = round === 2 || exposed;
      const action = {
        kind: 'choose', option: changed ? 'tangerine' : 'locust', reason: 'private rationale',
        ...(exposed && { citation: 'tangerine', share: '試試這家。' }),
      };
      const answer = await base.agent(key, 'act', { task_id: packet.task.id, action, model: exposed ? 'm1' : 'm2' });
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
    }
  }
  const report = await experimentReport(base.ctx, experiment.id);
  assert.equal(report.rows.length, 4);
  assert.equal(report.experiment.worlds[0].status, 'limit_reached');
  assert.deepEqual(report.summary.map((group) => group.completed), [1, 1]);
  assert.deepEqual(report.summary.map((group) => group.citations), [2, 0]);
  assert.ok(report.limitations.includes('mixed_interaction'));
  assert.ok(report.limitations.includes('mixed_models'));
  assert.ok(!report.limitations.includes('incomplete'));
  assert.ok(!report.limitations.includes('missing_excerpts'));
  assert.deepEqual(report.summary[1].choices, { '刺槐': 1, '柑橘': 1 });
  assert.ok(!JSON.stringify(report).includes(text));
  assert.ok(!JSON.stringify(report).includes('private rationale'));
  for (const row of report.rows) {
    const packet = packets.get(row.task_id);
    const exposed = row.source_id === a;
    assert.equal(row.exposed, exposed);
    assert.deepEqual(row.order, packet.view.options.map((item) => item.id));
    assert.deepEqual(row.option_prices, packet.view.options.map((item) => item.price));
    assert.equal(row.position, row.order.indexOf(row.choice_id) + 1);
    assert.equal(row.price, row.choice_id === 'tangerine' ? 110 : 100);
    assert.equal(row.model, exposed ? 'm1' : 'm2');
    assert.equal(row.evidence.corpus_hash, exposed ? corpus.corpus_hash : null);
    assert.equal(row.evidence.excerpts.length, exposed ? 1 : 0);
    assert.deepEqual(row.citations, exposed ? ['柑橘年報'] : []);
    assert.equal(row.citation_type, exposed ? 'voluntary' : null);
    assert.equal(row.citation_method, exposed ? 'field' : null);
    assert.deepEqual(row.evidence.peers, packet.view.recommendations.map(({ from, option }) => ({ from, option })));
  }
});

test('1,000 seats from paired living residents and earlier eras fit one atomic D1 batch and export', async (t) => {
  const base = openBase(t);
  const profiles = Array.from({ length: 100 }, (_, i) => ({ name: '甲' + i }));
  const { members } = await base.must('POST', '/api/eras/living/import', { version: 1, profiles });
  for (const name of ['空白一', '空白二']) await base.must('POST', '/api/eras', { name, kind: 'blank', initial: { count: 200 } });
  const { eras } = await base.must('GET', '/api/eras?members=1');
  const ids = eras.flatMap((era) => era.members.map(({ id }) => id));
  assert.equal(ids.length, 500);
  const commit = base.store.commit;
  let batches = 0;
  base.store.commit = async (operations) => {
    batches++;
    const statements = compileBatch(operations);
    assert.ok(statements.every(({ params }) => params.length <= 100));
    return commit(operations);
  };
  const { experiment } = await createExperiment(base.ctx, {
    ...basic, template: 'tool_choice', config: { catalog }, groups: pair(ids, ids),
  });
  assert.equal(batches, 1);
  assert.equal(experiment.worlds.length, 8);
  const report = await experimentReport(base.ctx, experiment.id);
  assert.equal(report.rows.length, 1000);
  assert.equal(experimentCsv(report).split('\r\n').length, 1002);
  const snapshots = report.rows.filter((row) => row.source_id === members[0].id);
  assert.equal(snapshots[0].snapshot_id, snapshots[1].snapshot_id);
  assert.deepEqual(report.summary.map((entry) => entry.unfinished), [500, 500]);
});

test('a paired tool study suppresses a sample’s earlier reading unless deliberately assigned', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const { corpus } = await freezeCorpus(base.ctx, { name: '舊教材', documents: [{ title: '航運', text: '先前的閱讀' }] });
  const { snapshot } = await base.must('POST', '/api/residents/' + id + '/snapshots', { corpus_id: corpus.id });
  const { experiment } = await createExperiment(base.ctx, {
    ...basic, template: 'tool_choice', max_rounds: 1, groups: pair([id], [id]), snapshots: { [id]: snapshot.id },
    config: { question: '哪間航運值得推薦？', catalog, discussion: 1 },
  });
  for (const { world_id } of experiment.worlds) {
    await base.must('POST', '/api/worlds/' + world_id + '/start', {});
    const key = await base.key({ type: 'world', world_id });
    const { body } = await base.agent(key, 'next');
    assert.equal(body.view.sharing, 0);
    assert.equal(body.you.experience?.corpus, undefined);
    const action = { kind: 'choose', option: 'locust', reason: '比較過柑橘年報，還是想省錢。' };
    const answer = await base.agent(key, 'act', { task_id: body.task.id, action });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  }
  const { rows } = await experimentReport(base.ctx, experiment.id);
  assert.deepEqual(rows[0].order, rows[1].order);
  assert.ok(rows.every((row) => row.snapshot_id === snapshot.id && row.citation_method === 'source_name'));
  assert.deepEqual(rows[0].citations, ['柑橘年報']);
  assert.equal(rows[0].choice, '刺槐');
});
