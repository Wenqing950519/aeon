// Everything a person can send to AEON, and what becomes of it when the sample data is cleared. A route that is new, or a
// field that is new on one of these, fails here until somebody decides what it leaves behind.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ADMIN } from '../src/core/settings.mjs';
import { AEON_LOG, transact } from '../src/core/tx.mjs';
import { ADMIN_ROUTES } from '../src/http/admin.mjs';
import { TABLES } from '../src/store/schema.mjs';
import { ORIGIN, openBase } from './helpers.mjs';

globalThis.location = { hostname: 'localhost' };
const { reasonWords } = await import('../public/js/pages/settings-demo.mjs');

const everythingIn = async (store) => (await Promise.all(Object.keys(TABLES).map(async (table) => (await store.list(table)).map((row) => ({ op: 'insert', table, row }))))).flat();

let seeded;
// An AEON with the sample data, made once and copied for every case.
async function openSample(context) {
  if (!seeded) {
    const first = openBase();
    const { residents, worlds } = await first.must('POST', '/api/aeon/seed-demo', {});
    seeded = { residents, worlds, rows: await everythingIn(first.store) };
    first.store.close();
  }
  const base = openBase(context);
  await base.store.commit(seeded.rows);
  base.ctx.random(9000); // Past the ids that are taken.
  base.clock.minutes(60);
  const said = [];
  const say = (what) => {
    said.push(`我親手寫的${what}`);
    return said.at(-1);
  };
  return { ...seeded, ...seeded.worlds, base, must: base.must, someone: seeded.residents[0], said, say };
}

const isPlain = (field) => typeof field === 'symbol' || field in Object.prototype || ['toJSON', 'then'].includes(field);

// A body that remembers which of its fields somebody asked for, however deep they are.
function watched(value, asked, path = '') {
  if (Array.isArray(value)) return value.map((one) => watched(one, asked, path));
  if (!value || typeof value !== 'object') return value;
  return new Proxy(value, {
    get(target, field) {
      if (isPlain(field)) return target[field];
      asked.add(path + field);
      return watched(target[field], asked, `${path}${field}.`);
    },
  });
}

function fieldsOf(value, path = '') {
  if (Array.isArray(value)) return value.flatMap((one) => fieldsOf(one, path));
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([field, inner]) => [path + field, ...fieldsOf(inner, `${path}${field}.`)]);
}

// ---- Steps on the way to a case ----

const openRound = ({ must, freeform }) => must('POST', `/api/worlds/${freeform}/open-round`, {});
const turnsOf = ({ base, freeform }) => base.store.list('tasks', { where: { world_id: freeform, kind: 'turn', status: 'open' } });

async function aiDecides(sample) {
  const key = await sample.base.key();
  for (let left = 3; left > 0; left -= 1) {
    const { body } = await sample.base.agent(key, 'next');
    await sample.base.agent(key, 'act', { task_id: body.task.id, action: { kind: 'pass' } });
  }
}

const alertOf = async ({ base }, rule = 'limit_reached') => (await base.store.list('alerts', { where: { rule } }))[0].id;
const remember = async ({ must, someone }, text = '先記一條。') => (await must('POST', `/api/residents/${someone}/memory/add`, { text })).memory;
const lessonOf = async ({ must }) => (await must('GET', '/api/lessons?status=pending')).lessons[0];
const assign = async ({ must, someone }) => (await must('POST', '/api/tasks', { title: '整理', brief: '整理一下。', resident_id: someone })).task.id;
const letLive = ({ must, someone }) => must('POST', '/api/life', { residents: [someone], enabled: true, grant: 3 });
const report = (say) => JSON.stringify({ summary: say('報告摘要'), content: say('報告內容'), lesson: say('心得'), memory_items: [{ text: say('整理後的記憶') }] });

async function finishAll({ must, harbor, freeform }) {
  for (const id of [harbor, freeform]) await must('POST', `/api/worlds/${id}/finish`, {});
}

// ---- What stays ----
// Each names where it goes, what is sent, and what must be on the list before anything is cleared: [id, reason].
// optional: fields the route also takes that hold nothing of theirs here.

const STAYS = [
  ['POST /api/worlds/:id/pause', (s) => ({ id: s.freeform, body: { reason: s.say('暫停原因') }, stays: [s.freeform, 'pause'] })],
  ['POST /api/worlds/:id/host', async (s) => {
    await openRound(s);
    await aiDecides(s);
    return { id: s.freeform, body: { public: s.say('公開結果'), private: { s01: s.say('悄悄話') }, notes: s.say('世界筆記'), flags: [s.say('提醒')] }, stays: [s.freeform, 'ruling'] };
  }],
  ['POST /api/worlds/:id/paste', async (s) => {
    await openRound(s);
    const { people } = await s.must('GET', `/api/worlds/${s.freeform}/prompt`);
    const answers = Object.fromEntries(people.map(({ seat }) => [seat, { kind: 'intent', do: s.say(`${seat}的行動`), say: s.say(`${seat}的話`) }]));
    const copied = people.map(({ task_id, step, memory_version, profile_version }) => ({ task_id, step, memory_version, profile_version }));
    return { id: s.freeform, body: { text: JSON.stringify(answers), people: copied, ai_label: s.say('聊天 AI 的名稱') }, optional: ['written_from', 'people.written_from'], stays: [s.freeform, 'paste'] };
  }],
  ['POST /api/tasks/:id/paste', async (s) => {
    await openRound(s);
    const [{ id }] = await turnsOf(s);
    const text = JSON.stringify({ kind: 'intent', do: s.say('行動'), say: s.say('話') });
    return { id, body: { text, ai_label: s.say('聊天 AI 的名稱') }, optional: ['step', 'memory_version', 'profile_version', 'take', 'written_from'], stays: [s.freeform, 'paste'] };
  }],
  ['POST /api/tasks/:id/paste', async (s) => ({
    id: await assign(s), body: { text: report(s.say), ai_label: s.say('聊天 AI 的名稱') }, optional: ['step', 'memory_version', 'profile_version', 'take', 'written_from'], stays: [s.someone, 'task'],
  })],
  ['POST /api/alerts/:id/ack', async (s) => ({ id: await alertOf(s), body: { note: s.say('警示備註') }, stays: [s.harbor, 'alert'] })],
  ['POST /api/alerts/ack', async (s) => ({ body: { ids: [await alertOf(s), await alertOf(s, 'outside_contact')], note: s.say('一次寫給很多則的備註') }, stays: [s.freeform, 'alert'] })],

  ['PATCH /api/residents/:id', (s) => ({
    id: s.someone, body: { name: s.say('名字'), persona: s.say('個性'), core: { role: s.say('角色'), values: s.say('價值'), boundaries: s.say('底線') }, color: '#123456', auto_approve: true },
    stays: [s.someone, 'profile'],
  })],
  ['POST /api/residents/:id/memory/add', (s) => ({ id: s.someone, body: { text: s.say('記憶'), kind: 'lesson', importance: 7 }, optional: ['source', 'id'], stays: [s.someone, 'memory'] })],
  ['POST /api/residents/:id/memory/change', async (s) => {
    const { id: base, items: [{ id }] } = await remember(s);
    return { id: s.someone, body: { id, base, text: s.say('改過的記憶'), kind: 'skill', importance: 3 }, optional: ['source'], stays: [s.someone, 'memory'] };
  }],
  ['POST /api/residents/:id/memory/remove', async (s) => {
    const { id: base, items: [{ id }] } = await remember(s, s.say('拿掉的記憶'));
    return { id: s.someone, body: { id, base }, stays: [s.someone, 'memory'] };
  }],
  ['POST /api/residents/:id/memory/back', async (s) => {
    const { id: version_id, items: [{ id }] } = await remember(s, s.say('放回的記憶'));
    await s.must('POST', `/api/residents/${s.someone}/memory/remove`, { id });
    return { id: s.someone, body: { id, version_id }, stays: [s.someone, 'memory'] };
  }],
  ['POST /api/residents/:id/memory/restore', async (s) => ({ id: s.someone, body: { version_id: (await s.must('GET', `/api/residents/${s.someone}`)).memory.id }, stays: [s.someone, 'memory'] })],
  ['POST /api/residents/:id/memory/reset', (s) => ({ id: s.someone, body: { note: s.say('清空的原因') }, stays: [s.someone, 'memory'] })],
  ['POST /api/residents/:id/memory/edit', async (s) => {
    const { id: base, items: [{ id }] } = await remember(s);
    return { id: s.someone, body: { base, note: s.say('整份重寫的原因'), items: [{ id, text: s.say('整份重寫的記憶'), kind: 'lesson', importance: 5 }] }, optional: ['items.source'], stays: [s.someone, 'memory'] };
  }],
  ...[{ decision: 'approve', text: '改寫', note: '備註' }, { decision: 'approve', text: '改寫' }, { decision: 'approve', note: '備註' }, { decision: 'reject', note: '備註' }].map(({ decision, ...words }) =>
    ['POST /api/lessons/:id/review', async (s) => {
      const { id, resident_id: resident } = await lessonOf(s);
      const body = { decision, seen: 'pending', ...Object.fromEntries(Object.entries(words).map(([field, what]) => [field, s.say(`心得的${what}`)])) };
      return { id, body, optional: ['text', 'note'], stays: [resident, 'lesson'] };
    }]),
  ...['approve', 'reject'].map((decision) => ['POST /api/lessons/review', async (s) => {
    const { id, resident_id: resident } = await lessonOf(s);
    return { body: { ids: [id], decision, note: s.say('一次寫給很多條的備註') }, stays: [resident, 'lesson'] };
  }]),
  ['POST /api/tasks', (s) => ({ body: { title: s.say('標題'), brief: s.say('說明'), deliverable: s.say('要交回什麼'), resident_id: s.someone }, stays: [s.someone, 'task'] })],
  ['POST /api/tasks/:id/cancel', async (s) => ({ id: await assign(s), body: {}, stays: [s.someone, 'task'] })],
  ...['use', 'drop'].map((decision) => ['POST /api/tasks/:id/review', async (s) => {
    const id = await assign(s);
    await s.must('POST', `/api/tasks/${id}/paste`, { text: report(s.say) });
    const { base } = (await s.must('GET', `/api/tasks/${id}`)).tidy;
    return { id, body: { decision, base, expected_head_version: base, from_list: [], keep: [] }, stays: [s.someone, 'task'] };
  }]),
  ['POST /api/designs/import', async (s) => {
    const { resident: { name: resident } } = await s.must('GET', `/api/residents/${s.someone}`);
    const design = { tasks: [{ title: s.say('設計裡的標題'), brief: s.say('設計裡的說明'), deliverable: s.say('設計裡要交回什麼'), resident }] };
    return { body: { design, preview: (await s.must('POST', '/api/designs/preview', design)).preview, publish_tasks: true }, optional: ['design.worlds', 'design.tasks.resident_id'], stays: [s.someone, 'task'] };
  }],
  ['POST /api/worlds', (s) => ({
    body: { name: s.say('世界名稱'), purpose: s.say('目的'), guidelines: s.say('守則'), template: 'freeform', residents: [s.someone], config: { setting: s.say('情境'), roles: { [s.someone]: s.say('扮演的角色') } }, mode: 'auto', max_rounds: 2, parallelism: 1, seed: 3, freeze_memory: false },
    optional: ['research'], stays: [s.someone, 'world'],
  })],
  ['POST /api/residents/:id/snapshots', (s) => ({ id: s.someone, body: {}, optional: ['revision', 'memory_version', 'profile_version', 'corpus_id'], stays: [s.someone, 'sample'] })],
  ['POST /api/experiments', (s) => ({
    body: { name: s.say('對照'), template: 'harbor', design: 'isolated', groups: ['甲', '乙'].map((name) => ({ name, residents: [s.someone], exposed: false })) },
    optional: ['seed', 'corpus_id', 'snapshots', 'config', 'purpose', 'guidelines', 'max_rounds', 'parallelism'], stays: [s.someone, 'sample'],
  })],
  ['POST /api/residents/:id/comparisons', async (s) => {
    const { snapshot } = await s.must('POST', `/api/residents/${s.someone}/snapshots`, {});
    return { id: s.someone, body: { snapshot_id: snapshot.id, name: s.say('實驗名稱'), seed: 5, config: { goal: s.say('實驗目標') } }, optional: ['config.budget', 'config.price_uplift', 'config.max_steps'], stays: [s.someone, 'sample'] };
  }],
  ['POST /api/life', (s) => ({
    body: { residents: [s.someone], enabled: true, social: true, continuous: false, wake: true, exclusive: true, grant: 2, web_sources: ['https://museum.example.org/news'] }, optional: ['steps'], stays: [s.someone, 'life'],
  })],
  ['POST /api/life', (s) => ({ body: { residents: [s.someone], steps: 3 }, stays: [s.someone, 'life'] })],
  ['POST /api/residents/:id/life/prompt', async (s) => {
    await letLive(s);
    return { id: s.someone, body: { wake: false }, stays: [s.someone, 'life'] };
  }],
  ['POST /api/residents/:id/life/paste', async (s) => {
    await letLive(s);
    await s.must('POST', `/api/residents/${s.someone}/life/prompt`, {});
    const choice = { kind: 'read', source: 'roster', intent: s.say('想做的事'), reason: s.say('理由') };
    return { id: s.someone, body: { text: JSON.stringify(choice), revision: 0, skip: false, give_up: false }, stays: [s.someone, 'life'] };
  }],
  ['POST /api/residents/:id/life/leave', async (s) => {
    await letLive(s);
    return { id: s.someone, body: {}, stays: [s.someone, 'life'] };
  }],
  ['POST /api/keys', (s) => ({ body: { label: s.say('連線的名稱'), client_hint: s.say('用在哪裡'), scope: { type: 'resident', resident_id: s.someone, world_id: s.harbor }, days: 7 }, optional: ['step_limit', 'scope.resident_ids', 'start', 'request_id'], stays: [s.someone, 'key'] })],
  ['POST /api/keys', (s) => ({ body: { label: s.say('連線的名稱'), scope: { type: 'world', world_id: s.freeform } }, optional: ['step_limit', 'client_hint', 'days', 'scope.resident_ids', 'start', 'request_id'], stays: [s.freeform, 'key'] })],
  ['POST /api/keys/:id/renew', async (s) => ({ id: (await s.must('POST', '/api/keys', { label: '只給他', scope: { type: 'resident', resident_id: s.someone } })).key.id, body: { cut_off: true }, stays: [s.someone, 'key'] })],
];

// ---- What a person may do to look around ----

const LOOKS = [
  ['POST /api/worlds/:id/parallelism', (s) => ({ id: s.freeform, body: { parallelism: 2 } })],
  ['POST /api/worlds/:id/rounds', (s) => ({ id: s.freeform, body: { max_rounds: 9 } })],
  ['POST /api/worlds/:id/start', (s) => ({ id: s.procurement, body: {} })],
  ['POST /api/worlds/:id/open-round', (s) => ({ id: s.freeform, body: {} })],
  ['POST /api/worlds/:id/settle', async (s) => {
    await openRound(s);
    return { id: s.freeform, body: { force: true } };
  }],
  ['POST /api/worlds/:id/settle', async (s) => {
    await s.must('POST', `/api/worlds/${s.procurement}/start`, {});
    return { id: s.procurement, body: { force: true } };
  }],
  ['POST /api/worlds/:id/pause', (s) => ({ id: s.freeform, body: {}, optional: ['reason'] })],
  ['POST /api/worlds/:id/resume', async (s) => {
    await s.must('POST', `/api/worlds/${s.freeform}/pause`, {});
    return { id: s.freeform, body: {}, optional: ['max_rounds'] };
  }],
  ['POST /api/worlds/:id/resume', (s) => ({ id: s.harbor, body: { max_rounds: 5 } })],
  ['POST /api/worlds/:id/finish', (s) => ({ id: s.freeform, body: {} })],
  ['POST /api/worlds/:id/demo-round', (s) => ({ id: s.freeform, body: {} })],
  ['POST /api/alerts/:id/ack', async (s) => ({ id: await alertOf(s), body: {}, optional: ['note'] })],
  ['POST /api/alerts/ack', async (s) => ({ body: { ids: [await alertOf(s)] }, optional: ['note'] })],
  ...['approve', 'reject'].map((decision) => ['POST /api/lessons/:id/review', async (s) => ({ id: (await lessonOf(s)).id, body: { decision }, optional: ['text', 'note', 'seen'] })]),
  ...['approve', 'reject'].map((decision) => ['POST /api/lessons/review', async (s) => ({ body: { ids: [(await lessonOf(s)).id], decision }, optional: ['note'] })]),
  ['POST /api/residents/:id/retire', async (s) => {
    await finishAll(s);
    return { id: s.someone, body: {} };
  }],
  ['POST /api/eras/:id/extract', async (s) => {
    await finishAll(s);
    return { id: 'living', body: { version: 1, ids: [s.someone] } };
  }],
  ['POST /api/keys/:id/revoke', async (s) => ({ id: (await s.must('POST', '/api/keys', { label: '用過就收回', scope: { type: 'resident', resident_id: s.someone } })).key.id, body: {} })],
];

// ---- What never touches the sample ----

const ELSEWHERE = {
  'the shared daily library is independent of the sample population': ['POST /api/library', 'POST /api/library/:id/archive'],
  'frozen reading contains no references to a resident': ['POST /api/corpora'],
  'a timed daily connection': ['POST /api/explorations', 'POST /api/explorations/:id/renew', 'POST /api/explorations/:id/wrap', 'POST /api/explorations/:id/stop'],
  'the research space and its independent population': ['POST /api/spaces', 'PATCH /api/spaces/:id', 'POST /api/space-people'],
  'the account': ['POST /api/admin/setup', 'POST /api/admin/login', 'POST /api/admin/logout', 'POST /api/admin/password'],
  'makes or changes something of their own': ['POST /api/residents', 'POST /api/eras', 'POST /api/eras/:id/import', 'POST /api/eras/:id/rename', 'POST /api/eras/:id/delete'],
  'holds for all of AEON': ['POST /api/life/parallelism', 'POST /api/rules', 'POST /api/aeon/pause', 'POST /api/aeon/resume', 'POST /api/aeon/settings'],
  'writes nothing': ['POST /api/residents/read', 'POST /api/designs/preview', 'POST /api/verify', 'POST /api/aeon/try', 'POST /api/aeon/copies/try'],
  'tries out a backup beside the present data': [
    'POST /api/aeon/restore', 'POST /api/aeon/restore/whole', 'POST /api/aeon/restore/:id/part',
    'POST /api/aeon/restore/:id/next', 'POST /api/aeon/restore/:id/stop',
  ],
  'is about all the data at once': ['POST /api/aeon/import', 'POST /api/aeon/restore/:id/finish', 'POST /api/aeon/copies', 'POST /api/aeon/copies/restore'],
  'is the sample itself': ['POST /api/aeon/seed-demo', 'POST /api/aeon/clear-demo'],
};

test('it is decided for every route that writes what it leaves in the sample data', () => {
  const routes = ADMIN_ROUTES.filter(([method]) => method !== 'GET').map(([method, path]) => `${method} ${path}`);
  assert.deepEqual([...new Set([...STAYS, ...LOOKS].map(([route]) => route).concat(Object.values(ELSEWHERE).flat()))].sort(), routes.sort());
});

// Sends one case the way the page would and sees to it that no field goes by unnoticed.
async function run(sample, [route, prepare]) {
  const { id, body, optional = [], stays } = await prepare(sample);
  const [, , handler] = ADMIN_ROUTES.find(([method, path]) => `${method} ${path}` === route);
  const asked = new Set();
  await handler({ ctx: sample.base.ctx, params: [id], body: watched(body, asked), query: new URLSearchParams(), origin: ORIGIN });
  const known = new Set([...fieldsOf(body), ...optional]);
  assert.deepEqual([...asked].filter((field) => !known.has(field)), [], 'a field nobody has written here yet');
  return stays;
}

for (const [index, one] of STAYS.entries()) {
  test(`what a person wrote or decided stays: ${one[0]} (${index + 1})`, async (context) => {
    const sample = await openSample(context);
    const { base, must, said } = sample;
    const [id, reason] = await run(sample, one);
    const { preview, ...listed } = await must('GET', '/api/aeon/clear-demo');
    const entry = listed.kept.find((kept) => kept.id === id);
    assert.ok(entry?.why.includes(reason), `${reason} has to be on the list: ${JSON.stringify(listed.kept)}`);
    for (const { type, why } of listed.kept) for (const name of why) assert.ok(reasonWords(type, name), `${type} ${name} needs words`);
    assert.deepEqual(await must('POST', '/api/aeon/clear-demo', { preview }), listed);
    const left = JSON.stringify(await everythingIn(base.store));
    for (const text of said) assert.ok(left.includes(text), `${text} is gone`);
    assert.equal((await must('POST', '/api/verify', await must('GET', '/api/aeon/export'))).ok, true);
  });
}

for (const [index, one] of LOOKS.entries()) {
  test(`looking around keeps nothing: ${one[0]} (${index + 1})`, async (context) => {
    const sample = await openSample(context);
    await run(sample, one);
    const { preview, ...listed } = await sample.must('GET', '/api/aeon/clear-demo');
    assert.match(preview, /^[0-9a-f]{64}$/);
    assert.deepEqual(listed, { removed: { worlds: 3, residents: 6 }, kept: [] });
  });
}

test('an entry nobody has decided about counts as work, and so does one that says more than it used to', async (context) => {
  const { base, must, harbor, freeform, someone } = await openSample(context);
  await transact(base.ctx, async (tx) => {
    tx.event(harbor, { kind: 'world_noted', actor: ADMIN, data: {} });
    tx.event(freeform, { kind: 'world_started', actor: ADMIN, data: { because: '想看看' } });
    tx.event(AEON_LOG, { kind: 'resident_thanked', actor: ADMIN, data: { resident_id: someone } });
  });
  const { kept } = await must('GET', '/api/aeon/clear-demo');
  assert.deepEqual([harbor, freeform, someone].map((id) => kept.find((one) => one.id === id).why.includes('other')), [true, true, true]);
});
