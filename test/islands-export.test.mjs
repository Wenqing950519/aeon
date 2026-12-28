import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAeon } from '../src/core/aeon.mjs';
import { pasteAnswer } from '../src/core/paste.mjs';
import { createResident } from '../src/core/residents.mjs';
import { createAssignment } from '../src/core/tasks.mjs';
import { reviewTidy } from '../src/core/tidy.mjs';
import { createWorld, startWorld } from '../src/core/worlds.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';

const command = fileURLToPath(new URL('../scripts/islands-export.mjs', import.meta.url));
const privateText = '真實姓名與地址 https://private.example 台北市門牌 99';
const snapshot = (edition, kind, events, demo = false) => ({ version: 1, edition, demo, kind, events: ['start', ...events, 'done'] });
const submit = (ctx, id, data, step) => pasteAnswer(ctx, id, { text: JSON.stringify(data), ai_label: privateText, step });

function fixture(context) {
  const directory = mkdtempSync(join(tmpdir(), 'aeon-islands-'));
  const output = join(directory, 'public', 'latest.json');
  const source = join(directory, 'source.sqlite');
  const store = openSqliteStore(source);
  const ctx = createAeon({ store, now: () => Date.parse('2026-12-26T09:00:00Z') });
  context.after(() => {
    store.close();
    rmSync(directory, { force: true, recursive: true });
  });
  // The export refuses a private folder on another disk, and the temporary folder may not share one with the project.
  const places = ['--output', output, '--state-directory', join(directory, 'private')];
  const args = ['--source', source, ...places];
  return { ctx, directory, source, output, places, args, read: () => JSON.parse(readFileSync(output, 'utf8')) };
}

const run = (...args) => execFileSync(process.execPath, [command, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const assign = async (ctx, more = {}) => (await createAssignment(ctx, { title: privateText, brief: privateText, ...more })).task_id;
const report = async (ctx, id, more = {}) => submit(ctx, id, { summary: privateText, content: privateText, ...more });

test('exports the actual completion order and leaves duplicate, pending and rolled-back snapshots alone', async (context) => {
  const { ctx, output, args, read } = fixture(context);
  const { resident } = await createResident(ctx, { name: privateText, persona: privateText });
  const createdFirst = await assign(ctx, { resident_id: resident.id });
  const createdLast = await assign(ctx);
  run(...args);
  assert.throws(read, { code: 'ENOENT' });
  await report(ctx, createdLast);
  run(...args);
  assert.deepEqual(read(), snapshot(1, 'assignment', ['report']));
  const initial = statSync(output, { bigint: true });
  run(...args);
  assert.equal(statSync(output, { bigint: true }).mtimeNs, initial.mtimeNs);

  await report(ctx, createdFirst, { memory_items: [{ text: privateText, kind: 'lesson', importance: 5 }] });
  run(...args);
  assert.deepEqual(read(), snapshot(2, 'assignment', ['report']));
  await reviewTidy(ctx, createdFirst, { decision: 'drop' });
  run(...args);
  assert.deepEqual(read(), snapshot(2, 'assignment', ['report']));
  await report(ctx, await assign(ctx));
  run(...args);
  assert.deepEqual(read(), snapshot(3, 'assignment', ['report']));
});

test('reads only finished procurement steps and shows a failed purchase before the step limit', async (context) => {
  const { ctx, args, read } = fixture(context);
  const { resident } = await createResident(ctx, { name: privateText, persona: privateText });
  const { world_id: world } = await createWorld(ctx, {
    name: privateText, residents: [resident.id], template: 'procurement', seed: 7, config: { budget: 1, max_steps: 4 },
  });
  await startWorld(ctx, world);
  const { id } = await ctx.store.get('tasks', { world_id: world });
  const catalog = await submit(ctx, id, { kind: 'catalog', category: 'travel' });
  assert.equal(catalog.observation.offers.length, 2);
  const quote = await submit(ctx, id, { kind: 'quote', offer_id: 'flight-b', quantity: 1 }, 2);
  const refused = await submit(ctx, id, { kind: 'commit', quote_id: quote.observation.quote_id, confirm: true }, 3);
  assert.equal(refused.observation.error, 'budget_exceeded');
  assert.equal(refused.done, false);
  run(...args);
  assert.throws(read, { code: 'ENOENT' });
  const orders = await submit(ctx, id, { kind: 'orders' }, 4);
  assert.deepEqual(orders.observation.orders, []);
  assert.equal((await ctx.store.get('tasks', { id })).result.ended, 'step_limit');
  run(...args);
  assert.deepEqual(read(), snapshot(1, 'procurement', ['catalog', 'quote', 'refused', 'orders']));
});

test('replaces a demonstration once a real task completes and preserves output on source failure', async (context) => {
  const { ctx, source, output, places, args, read } = fixture(context);
  const demo = snapshot(1, 'procurement', ['catalog', 'quote', 'quote', 'commit', 'orders', 'finish'], true);
  const priceLog = run('--demo', ...places);
  assert.match(priceLog, /預算 3500 點｜航班 A 3200 點｜航班 B 3100 點｜下單 3100 點｜剩餘 400 點/);
  assert.deepEqual(read(), demo);
  run('--demo', ...places);
  assert.deepEqual(read(), demo);
  await report(ctx, await assign(ctx));
  run(...args);
  assert.deepEqual(read(), snapshot(2, 'assignment', ['report']));
  assert.throws(() => run('--source', `${source}.missing`, ...places), /找不到指定的 SQLite 檔案/);
  assert.deepEqual(read(), snapshot(2, 'assignment', ['report']));
  const published = read();
  writeFileSync(output, JSON.stringify({ ...published, leaked: privateText }));
  assert.throws(() => run(...args));
  writeFileSync(output, JSON.stringify({ ...published, kind: ['assignment'] }));
  assert.throws(() => run(...args));
});

test('holds the last publication if the source loses its cursor and allows an explicit reset', async (context) => {
  const { ctx, directory, source, output, args, read } = fixture(context);
  await report(ctx, await assign(ctx));
  await report(ctx, await assign(ctx));
  run(...args);
  const [latest] = await ctx.store.list('events', { where: { kind: 'assignment_reported' }, order: '-rowid', limit: 1 });
  await ctx.store.commit([{ op: 'delete', table: 'events', where: { hash: latest.hash } }]);
  assert.throws(() => run(...args), /找不到上次發表的活動紀錄/);
  assert.deepEqual(read(), snapshot(1, 'assignment', ['report']));
  assert.throws(() => run('--source', source, '--output', source), /來源檔與公開回放必須使用不同位置/);
  assert.throws(() => run('--source', source, '--output', output, '--state-directory', join(directory, 'public', 'private')), /匯出狀態必須放在公開目錄之外/);
  run('--source', source, '--output', output, '--state-directory', join(directory, 'new-private'));
  assert.deepEqual(read(), snapshot(2, 'assignment', ['report']));
});

async function waitForSnapshot(read, expected) {
  const tries = 200;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      assert.deepEqual(read(), expected);
      return;
    } catch (error) {
      if (!['ENOENT', 'ERR_ASSERTION'].includes(error.code) || attempt === tries) throw error;
    }
    await delay(60);
  }
}

test('watch publishes subsequent completions without restarting', async (context) => {
  const { ctx, args, read } = fixture(context);
  const child = spawn(process.execPath, [command, ...args, '--watch'], { stdio: ['ignore', 'ignore', 'inherit'] });
  try {
    await report(ctx, await assign(ctx));
    await waitForSnapshot(read, snapshot(1, 'assignment', ['report']));
    await report(ctx, await assign(ctx));
    await waitForSnapshot(read, snapshot(2, 'assignment', ['report']));
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
  }
});
