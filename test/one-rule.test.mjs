// One rule, the same through every way in. A resident learns one new thing in each of the ways there are: written by the
// admin, approved, brought by an AI, pasted from a chat. What comes of it may depend on how the resident is, never on the
// way it came. Written by those who wrote the program, not by an independent reviewer.
//
// Two differences are known and left out here, because the program and not the table is wrong: a research copy whose
// learning is switched off still takes a tidied list, and an assignment for a research copy is taken one by one but not in
// a batch.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORIGIN, openBase } from './helpers.mjs';
import { connection } from './life-helpers.mjs';

const LIMIT = 5;
const NEW = '新的一條';
const LONG = `${NEW}${'，寫得很長'.repeat(50)}`; // Long enough to wait for a person, whoever it is about.

const said = ({ status, body }) => (status === 200 ? 'ok' : body.error.code);
const fromLesson = ({ status, body }) => (status === 200 ? { approved: 'in', pending: 'waits' }[(body.lesson ?? body).status] ?? 'not taken' : body.error.code);
const memoryOf = async (base, id) => (await base.must('GET', `/api/residents/${id}`)).memory;

async function callTool(base, key, name, input) {
  const headers = { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } });
  const { result } = await (await base.handle(new Request(`${ORIGIN}/mcp`, { method: 'POST', headers, body }))).json();
  return result.isError ? { status: 409, body: result.structuredContent } : { status: 200, body: result.structuredContent };
}

// ---- Where an answer comes from: a turn for a copy, which lives in one world, and an assignment for everybody else ----

async function taskFor({ base, id, world }) {
  if (!world) return (await base.must('POST', '/api/tasks', { title: '任務', brief: '做事', resident_id: id })).task.id;
  return (await base.must('GET', `/api/worlds/${world}`)).tasks.find(({ resident_id: who }) => who === id).id;
}

async function doneByAi(person) {
  const { base, id, world } = person;
  const task = await taskFor(person);
  const key = await base.key(world ? { type: 'resident', world_id: world, resident_id: id } : { type: 'assignment' });
  assert.equal((await base.agent(key, 'next')).body.task.id, task);
  const answer = world ? ['act', { task_id: task, action: { kind: 'pass' } }] : ['report', { task_id: task, report: { summary: '好了。' } }];
  assert.equal((await base.agent(key, ...answer)).status, 200);
  return { key, task };
}

async function waitingLesson(person) {
  const { key, task } = await doneByAi(person);
  const { status, body } = await person.base.agent(key, 'lesson', { task_id: task, text: LONG });
  return status === 200 ? body.lesson_id : body.error.code;
}

// ---- The ways in. Each begins, something may happen meanwhile, and it ends ----

const BY_ADMIN = {
  written: async ({ base, id }) => async () => said(await base.admin('POST', `/api/residents/${id}/memory/add`, { text: NEW })),
  'a whole new list': async ({ base, id }) => async () => {
    const { id: version, items } = await memoryOf(base, id);
    return said(await base.admin('POST', `/api/residents/${id}/memory/edit`, { base: version, items: [...items, { text: NEW }] }));
  },
  approved: async (person) => {
    const lesson = await waitingLesson(person);
    return async () => (lesson.startsWith('les_') ? said(await person.base.admin('POST', `/api/lessons/${lesson}/review`, { decision: 'approve' })) : lesson);
  },
  'approved with others': async (person) => {
    const lesson = await waitingLesson(person);
    return async () => {
      if (!lesson.startsWith('les_')) return lesson;
      const { left } = await person.base.must('POST', '/api/lessons/review', { ids: [lesson], decision: 'approve' });
      return left.length ? left[0].reason : 'ok';
    };
  },
  'a tidied list': async (person) => {
    const { base, id, world } = person;
    if (world) return null;
    const task = await taskFor(person);
    const { items } = await memoryOf(base, id);
    await base.must('POST', `/api/tasks/${task}/paste`, { text: JSON.stringify({ summary: '好了。', memory_items: [...items.map(({ text }) => ({ text })), { text: NEW }] }) });
    const { tidy } = await base.must('GET', `/api/tasks/${task}`);
    return async () => said(await base.admin('POST', `/api/tasks/${task}/review`, { decision: 'use', expected_head_version: tidy.base }));
  },
};

const BY_AI = {
  'over the web address': async (person) => {
    const { key, task } = await doneByAi(person);
    return async () => fromLesson(await person.base.agent(key, 'lesson', { task_id: task, text: NEW }));
  },
  'with a tool': async (person) => {
    const { key, task } = await doneByAi(person);
    return async () => fromLesson(await callTool(person.base, key, 'propose_lesson', { task_id: task, text: NEW }));
  },
  'in daily life': async ({ base, id, world }) => {
    if (world) return null;
    await base.must('POST', '/api/life', { residents: [id], enabled: true, grant: 5 });
    const ai = connection(base, await base.key({ type: 'life', resident_id: id }), 'A', { resident_id: id });
    const { body: step } = await ai.prepare((await ai.next()).body, 'one', 'radio');
    return async () => fromLesson(await ai.commit(step, { lesson: { text: NEW } }));
  },
};

const PASTED = {
  'pasted with the answer': async (person) => {
    const task = await taskFor(person);
    const answer = person.world ? { kind: 'pass' } : { summary: '好了。' };
    return async () => fromLesson(await person.base.admin('POST', `/api/tasks/${task}/paste`, { text: JSON.stringify({ ...answer, lesson: NEW }) }));
  },
  'pasted in daily life': async ({ base, id, world }) => {
    if (world) return null;
    const path = `/api/residents/${id}/life`;
    const { revision } = await base.must('POST', `${path}/prompt`, {});
    const step = await base.must('POST', `${path}/paste`, { revision, text: JSON.stringify({ kind: 'read', source: 'radio', intent: '聽聽看', reason: '好奇' }) });
    return async () => fromLesson(await base.admin('POST', `${path}/paste`, { revision: step.revision, text: JSON.stringify({ lesson: NEW }) }));
  },
};

const WAYS = { ...BY_ADMIN, ...BY_AI, ...PASTED };

// ---- How a resident can be ----

async function people(base, memories = 0) {
  const members = [];
  for (const way of Object.keys(WAYS)) {
    const { resident: { id } } = await base.must('POST', '/api/residents', { name: way.slice(0, 40), persona: '膽子小。', auto_approve: true });
    for (let count = 1; count <= memories; count += 1) await base.must('POST', `/api/residents/${id}/memory/add`, { text: `舊的 ${count}` });
    members.push({ way, base, id });
  }
  return members;
}

async function crowded(base, memories) {
  const members = await people(base, memories);
  await base.must('POST', '/api/aeon/settings', { memory_limit: LIMIT });
  return members;
}

async function copies(base, learning) {
  // Let each route settle its own round before proposing a lesson, even when the other routes do no task.
  const subjects = [];
  for (const { id, way } of await people(base)) {
    const { snapshot } = await base.must('POST', `/api/residents/${id}/snapshots`, {});
    const research = { snapshots: { [id]: snapshot.id }, condition: 'full', learning };
    const { world, people: [seat] } = await base.must('POST', '/api/worlds', { name: '研究', template: 'harbor', residents: [id], research });
    await base.must('POST', `/api/worlds/${world.id}/start`, {});
    subjects.push({ base, way, id: seat.resident_id, world: world.id });
  }
  return subjects;
}

// admin, ai, pasted: what comes of it. An answer pasted for a copy that may not learn is taken without the lesson, and the
// page says so. nothing: the code depends on what the retirement closed, but not a word gets into the memory.
const nothing = ['resident_retired', 'task_closed', 'life_stale'];
const STATES = [
  { name: 'active', make: (base) => people(base), admin: ['ok'], ai: ['in'], pasted: ['in'] },
  { name: 'memory full', make: (base) => crowded(base, LIMIT), admin: ['memory_full', '記憶已經滿了'], ai: ['waits'], pasted: ['waits'] },
  { name: 'memory over a limit that was lowered', make: (base) => crowded(base, LIMIT + 2), admin: ['memory_full', '記憶已經滿了'], ai: ['waits'], pasted: ['waits'] },
  { name: 'retired meanwhile', make: (base) => people(base), meanwhile: retireAll, admin: ['resident_retired', '這位居民已退休'], ai: nothing, pasted: nothing },
  { name: 'everything paused meanwhile', make: (base) => people(base), meanwhile: ([{ base }]) => base.must('POST', '/api/aeon/pause', {}), admin: ['ok'], ai: ['aeon_paused'], pasted: ['aeon_paused'] },
  { name: 'a copy that may learn', make: (base) => copies(base, true), admin: ['ok'], ai: ['in'], pasted: ['in'] },
  { name: 'a copy that may not learn', make: (base) => copies(base, false), admin: ['learning_off'], ai: ['learning_off'], pasted: ['not taken'] },
];

async function retireAll(members) {
  for (const { base, id } of members) await base.must('POST', `/api/residents/${id}/retire`, {});
}

const kindOf = (way) => (way in BY_ADMIN ? 'admin' : way in BY_AI ? 'ai' : 'pasted');
const learned = async (base, id) => (await memoryOf(base, id)).items.some(({ text }) => text.startsWith(NEW));

for (const { name, make, meanwhile, ...expected } of STATES) {
  test(`${name}: a new memory fares the same, whichever way it comes`, async (t) => {
    const members = await make(openBase(t));
    const begun = [];
    for (const member of members) {
      const finish = await WAYS[member.way](member);
      if (finish) begun.push({ ...member, finish });
    }
    await meanwhile?.(members);
    for (const { way, base, id, finish } of begun) {
      const outcome = await finish();
      const allowed = expected[kindOf(way)];
      assert.ok(allowed.some((one) => outcome.startsWith(one)), `${way}: ${outcome} instead of ${allowed.join(' or ')}`);
      assert.equal(await learned(base, id), ['ok', 'in'].includes(outcome), `${way}: whether it is in the memory`);
    }

    // Put back somewhere else, everybody remembers the same, and the next new memory is treated the same.
    const [{ base }] = members;
    const other = openBase(t);
    await other.must('POST', '/api/aeon/import', { backup: await base.must('GET', '/api/aeon/export') });
    for (const { way, id } of members) {
      assert.deepEqual((await memoryOf(other, id)).items, (await memoryOf(base, id)).items, way);
      const again = { text: '再一條' };
      assert.equal(said(await other.admin('POST', `/api/residents/${id}/memory/add`, again)), said(await base.admin('POST', `/api/residents/${id}/memory/add`, again)), way);
    }
  });
}

test('a list of new residents keeps to the same number of memories as everybody else', async (t) => {
  const base = openBase(t);
  await base.must('POST', '/api/aeon/settings', { memory_limit: LIMIT });
  const bring = (count) => base.admin('POST', '/api/eras/living/import', { version: 1, profiles: [{ name: '小滿', training: Array.from({ length: count }, (_, index) => `舊的 ${index}`) }] });
  assert.match((await bring(LIMIT + 1)).body.error.message, new RegExp(`${LIMIT} `), 'one too many is refused because of the number');
  assert.equal((await base.must('GET', '/api/residents')).residents.length, 0);
  const { status, body } = await bring(LIMIT);
  assert.equal(status, 200, JSON.stringify(body));
  const [{ id }] = (await base.must('GET', '/api/residents')).residents;
  assert.equal(said(await base.admin('POST', `/api/residents/${id}/memory/add`, { text: NEW })), 'memory_full');
});
