// What an AI was given is kept word for word with its answer, and what many answers share is stored once.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fold, readGiven } from '../src/core/pieces.mjs';
import { playRound } from '../src/core/script-player.mjs';
import { addResidents, asBeforePieces, openBase, reprint, runningWorld } from './helpers.mjs';

const GUIDELINES = '先看清楚再決定，不要急。'.repeat(20);
// How many characters everything the AIs were given takes in the database.
const sizeOf = async (base) => JSON.stringify([(await base.store.list('tasks')).map(({ result }) => result?.given ?? result?.packet), await base.store.list('pieces')]).length;
const givenOf = async (base) => Object.fromEntries(await Promise.all((await base.store.list('tasks', { where: { status: 'done' } })).map(async (task) => [task.id, await readGiven(base.store, task)])));
const restore = (base, backup) => base.admin('POST', '/api/aeon/import', { backup });

test('every kind of task shows exactly what the AI received, whatever happened since', async (context) => {
  const base = openBase(context);
  const [reader] = await addResidents(base.ctx, 1, { persona: '讀得很仔細，會把每一句都看完再回答。'.repeat(12) });
  await base.must('POST', '/api/tasks', { title: '給某位居民', brief: '把重點整理成三句話。'.repeat(30), resident_id: reader });
  await base.must('POST', '/api/tasks', { title: '不給特定的人', brief: '列出三個地點。'.repeat(40) });
  await runningWorld(base, 2, { template: 'freeform', config: { setting: '停電的車站。'.repeat(40) }, guidelines: GUIDELINES });
  const participant = await base.key();
  const host = await base.key({ type: 'host' });
  const received = {};
  const answers = { turn: { action: { kind: 'pass' } }, host: { report: { public: '安靜。' } }, assignment: { report: { summary: '好了' } } };
  while (Object.keys(received).length < 5) {
    const key = Object.keys(received).length === 4 ? host : participant;
    const { body } = await base.agent(key, 'next');
    received[body.task.id] = body;
    const { action, report } = answers[body.task.kind];
    const { status } = await base.agent(key, action ? 'act' : 'report', { task_id: body.task.id, ...(action ? { action } : { report }) });
    assert.equal(status, 200);
  }
  await base.must('PATCH', `/api/residents/${reader}`, { persona: '變了' });
  for (const [id, body] of Object.entries(received)) {
    const { packet, task } = await base.must('GET', `/api/tasks/${id}`);
    assert.deepEqual(packet, Object.fromEntries(Object.keys(packet).map((field) => [field, body[field]])), body.task.title);
    assert.deepEqual(Object.keys(task.result).filter((field) => ['given', 'packet'].includes(field)), []);
  }
});

test('a part that many answers share is stored once', async (context) => {
  const base = openBase(context);
  const { id } = await runningWorld(base, 12, { template: 'harbor', guidelines: GUIDELINES });
  for (let round = 1; round <= 5; round += 1) await playRound(base.ctx, id);
  const size = await sizeOf(base);
  const whole = JSON.stringify(Object.values(await givenOf(base))).length;
  assert.ok(size * 2 < whole, `${size} characters hold what would take ${whole}`);
  const contents = (await base.store.list('pieces')).map(({ content }) => JSON.stringify(content));
  assert.equal(new Set(contents).size, contents.length);
  assert.equal(contents.filter((text) => text.includes(GUIDELINES)).length, 1);
});

test('content that looks like a pointer itself is kept as it is', async (context) => {
  const base = openBase(context);
  const tx = { pieces: new Map() };
  for (const packet of [{ view: { $: 'price', long: GUIDELINES } }, { view: [{ $: { deep: GUIDELINES } }] }]) {
    const kept = await fold(tx, { world_id: 'wld_x' }, packet);
    assert.deepEqual([kept, await readGiven(base.store, { result: kept }), tx.pieces.size], [{ packet }, packet, 0]);
  }
});

test('a backup brings every part back, and one that lost or changed a part is refused', async (context) => {
  const source = openBase(context);
  const { id } = await runningWorld(source, 3, { template: 'harbor', guidelines: GUIDELINES });
  await playRound(source.ctx, id);
  const backup = await source.must('GET', '/api/aeon/export');
  const given = await givenOf(source);
  const copy = openBase(context);
  assert.equal((await restore(copy, backup)).status, 200);
  assert.deepEqual(await givenOf(copy), given);
  assert.deepEqual((await copy.must('GET', '/api/aeon/export')).tables.pieces, backup.tables.pieces);

  const [first, ...rest] = backup.tables.pieces;
  const broken = { lost: rest, twice: [first, ...backup.tables.pieces], changed: [{ ...first, content: '別的內容' }, ...rest], moved: [{ ...first, owner: 'wld_other' }, ...rest] };
  for (const [what, pieces] of Object.entries(broken)) {
    const tables = { ...backup.tables, pieces };
    const refused = await restore(openBase(context), await reprint({ ...backup, tables }));
    assert.deepEqual([refused.status, refused.body.error?.code], [422, 'invalid_backup'], what);
  }
});

test('a backup from before is restored with the same contents, and takes no more room than a new one', async (context) => {
  const source = openBase(context);
  const { id } = await runningWorld(source, 8, { template: 'harbor', guidelines: GUIDELINES });
  for (let round = 1; round <= 5; round += 1) await playRound(source.ctx, id);
  const older = await asBeforePieces(source, await source.must('GET', '/api/aeon/export'));
  const copy = openBase(context);
  assert.equal((await restore(copy, older)).status, 200);
  assert.deepEqual(await givenOf(copy), await givenOf(source));
  assert.equal(await sizeOf(copy), await sizeOf(source));
});

test('the parts of a demo world go when it goes', async (context) => {
  const base = openBase(context);
  await base.must('POST', '/api/aeon/seed-demo', {});
  assert.ok(await base.store.count('pieces') > 0);
  await base.must('POST', '/api/aeon/clear-demo', {});
  assert.equal(await base.store.count('pieces'), 0);
});
