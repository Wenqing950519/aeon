// Replay the input schedule against the real HTTP handler. Expected rows are read only by the test.
// "node test/handoff-trace.mjs" emits the normalized, credential-free input to the external verifier.
import assert from 'node:assert/strict';
import schedule from './fixtures/handoff.json' with { type: 'json' };
import { firstMorning, successful } from './life-helpers.mjs';

const outcome = ({ body }) => {
  if (body.error) return body.error.code.replace(/^life_/, '');
  return body.replayed ? 'replay' : body.status ?? 'ok';
};

async function writeTrial({ base, id, detail }, sample, { value, id: trial }) {
  const initial = await detail();
  const study = await base.must('POST', '/api/worlds', {
    name: '修復站', template: 'freeform', config: { setting: '街區的修復站' }, residents: [id],
    research: { snapshots: { [id]: sample.id }, condition: 'full' },
  });
  const world = study.world.id;
  await base.must('POST', `/api/worlds/${world}/start`);
  const secret = await base.key({ type: 'world', world_id: world });
  const { task } = await successful(base.agent(secret, 'next'));
  const action = { kind: 'intent', do: value };
  await successful(base.agent(secret, 'act', { task_id: task.id, action }));
  const rows = await base.store.list('events', { where: { world_id: world, kind: 'decision' } });
  const saved = rows.find(({ data }) => data.task_id === task.id && data.action.do === value);
  assert.ok(saved);
  assert.notEqual(saved.data.resident_id, id);
  assert.deepEqual(await detail(), initial);
  return trial;
}

async function apply(state, { op, actor, gen, base, id, value }) {
  const { morning, clients } = state;
  if (op === 'snapshot') {
    const path = `/api/residents/${morning.id}/snapshots`;
    const { snapshot } = await morning.base.must('POST', path, { revision: base });
    state.sample = snapshot;
    return 'ok';
  }
  if (op === 'lab_write') {
    state.research.push(await writeTrial(morning, state.sample, { id, value }));
    return 'isolated';
  }
  const client = clients[actor];
  if (op === 'take') {
    const response = await client.next();
    if (response.body.status === 'ok') {
      state.run ??= response.body.run_id;
      assert.equal(response.body.run_id, state.run);
      assert.equal(response.body.generation, gen);
    }
    return outcome(response);
  }
  const packet = { resident_id: morning.id, run_id: state.run, generation: gen, revision: base };
  if (op === 'prepare') {
    const source = { read1: 'roster', read2: 'dropbox' }[id] ?? 'radio';
    return outcome(await client.prepare(packet, id, source));
  }
  assert.equal(op, 'commit');
  const question = { roster: '平日怎麼收件？', radio: '誰的收音機？', dropbox: '何時處理？' }[value];
  return outcome(await client.commit({ ...packet, action_id: id }, { open_question: question }));
}

export async function handoffTrace() {
  const morning = await firstMorning(null, { steps: schedule.budget });
  try {
    const state = { morning, clients: { A: await morning.key('A'), B: await morning.key('B') }, research: [] };
    const start = morning.base.clock.now;
    const results = [];
    for (const { at, op, actor, gen, base, id, value } of schedule.steps) {
      morning.base.clock.now = start + at * 60000;
      const status = await apply(state, { op, actor, gen, base, id, value });
      const { life: { revision, remaining } } = await morning.detail();
      results.push({ status, revision, remaining });
    }
    const { actions } = await morning.detail();
    const life = actions.toReversed().filter((row) => row.result).map((row) => row.action_id);
    return { results, final: { life, research: state.research, receipts: actions.filter((row) => row.receipt).length } };
  } finally {
    morning.base.store.close();
  }
}

if (import.meta.main) process.stdout.write(JSON.stringify(await handoffTrace(), null, 2) + '\n');
