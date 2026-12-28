// Shared fixtures: an in-memory AEON with a fixed clock and repeatable random IDs.
import assert from 'node:assert/strict';
import { createAeon } from '../src/core/aeon.mjs';
import { fingerprintOf } from '../src/core/backup.mjs';
import { VERSION_FIVE } from '../src/core/backup-lines.mjs';
import { hashOf } from '../src/core/canonical.mjs';
import { readGiven } from '../src/core/pieces.mjs';
import { createResident } from '../src/core/residents.mjs';
import { ONLINE } from '../src/core/restore.mjs';
import { createWorld, startWorld } from '../src/core/worlds.mjs';
import { createHandler } from '../src/http/handler.mjs';
import { openStore } from './engine.mjs';

export const ORIGIN = 'http://127.0.0.1:8800';
const START = Date.parse('2026-12-26T08:00:00.000Z');

function repeatableRandom() {
  let state = 1;
  return (length) => Uint8Array.from({ length }, () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return state >>> 16;
  });
}

export function openBase(context, store = openStore()) {
  const clock = { now: START, minutes(count) { this.now += count * 60_000; } };
  const ctx = createAeon({ store, now: () => clock.now, random: repeatableRandom() });
  const handle = createHandler({ ctx, isAdmin: () => true, readGlossary: async () => '# 名詞表', readGuide: async () => '# 使用說明' });
  context?.after(() => store.close());

  async function send(method, path, { body, headers }) {
    const response = await handle(new Request(ORIGIN + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
    return { status: response.status, body: await response.json() };
  }
  const admin = (method, path, body) => send(method, path, { body, headers: method === 'GET' ? {} : { origin: ORIGIN, 'x-aeon': '1' } });

  return {
    ctx, store, clock, handle, admin,
    // Same as admin(), but any refusal fails the test.
    async must(method, path, body) {
      const answer = await admin(method, path, body);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      return answer.body;
    },
    agent: (key, operation, body = {}) => send(['status', 'guide'].includes(operation) ? 'GET' : 'POST', `/agent/v1/${operation}`, {
      ...(['status', 'guide'].includes(operation) ? {} : { body }), headers: { authorization: `Bearer ${key}`, 'user-agent': 'test-client' },
    }),
    async key(scope = { type: 'all' }, label = '測試鑰匙') {
      return (await this.must('POST', '/api/keys', { label, scope })).secret;
    },
  };
}

// What the dashboard uses to talk to AEON, see public/js/api.mjs, without a browser. limits: how large a backup may be here,
// see src/core/restore.mjs. The same database with a new one of these is an AEON that was started again.
export function clientOf({ store, clock }, limits = {}) {
  const handle = createHandler({ ctx: createAeon({ store, now: () => clock.now }), isAdmin: () => true, limits: { ...ONLINE, ...limits } });
  return {
    async post(path, body) {
      const isFile = body instanceof Blob;
      const response = await handle(new Request(`${ORIGIN}/api${path}`, {
        method: 'POST', headers: { origin: ORIGIN, 'x-aeon': '1' }, body: isFile ? await body.arrayBuffer() : JSON.stringify(body ?? {}),
      }));
      const answer = await response.json();
      if (response.ok) return answer;
      throw Object.assign(new Error(answer.error.message), { code: answer.error.code, status: response.status });
    },
  };
}

// The file a person gets.
export const exportFile = async (base) => (await base.handle(new Request(`${ORIGIN}/api/aeon/export`))).blob();

// The same backup the way AEON wrote it before a part that many answers share was stored once.
export async function asBeforePieces(base, { tables: { pieces: _, ...tables }, ...backup }) {
  const tasks = [];
  for (const task of tables.tasks) {
    const { given, ...result } = task.result ?? {};
    tasks.push(given ? { ...task, result: { ...result, packet: await readGiven(base.store, task) } } : task);
  }
  const older = Object.fromEntries(Object.entries({ ...tables, tasks }).filter(([name]) => VERSION_FIVE.includes(name)));
  return { ...backup, format: 'aeon-backup-3', tables: older, fingerprint: await hashOf(older) };
}

// For a backup that was changed on purpose: the fingerprint that goes with what it holds now.
export const reprint = async (backup) => Object.assign(backup, { fingerprint: await fingerprintOf(backup) });

export async function addResidents(ctx, count, extra = {}) {
  const ids = [];
  for (let index = 1; index <= count; index += 1) ids.push((await createResident(ctx, { name: `居民${index}`, persona: '測試用的居民。', ...extra })).resident.id);
  return ids;
}

export async function runningWorld(base, count, input) {
  const residents = await addResidents(base.ctx, count);
  const { world_id: id } = await createWorld(base.ctx, { name: '測試世界', seed: 7, residents, ...input });
  await startWorld(base.ctx, id);
  return { id, residents };
}

// One key and one claimed packet per resident, in resident order.
export async function claimAll(base, residents, worldId) {
  const seats = [];
  for (const residentId of residents) {
    const key = await base.key({ type: 'resident', resident_id: residentId, world_id: worldId });
    const { body } = await base.agent(key, 'next');
    seats.push({ key, residentId, packet: body, taskId: body.task?.id });
  }
  return seats;
}

// Every text a round still waits for, one for each resident, as if a person had carried all of them to separate chats.
export async function copyEach(base, id) {
  const { round } = await base.store.get('worlds', { id });
  const tasks = await base.store.list('tasks', { where: { world_id: id, round, status: 'open' }, order: 'seat' });
  const copied = await Promise.all(tasks.map(async (task) => ({ ...task, ...await base.must('GET', `/api/tasks/${task.id}/prompt`) })));
  return { people: copied, prompts: copied.map(({ prompt }) => prompt) };
}

export const world = (base, id) => base.store.get('worlds', { id });

export const openAlerts = async (base, rule) => base.store.list('alerts', { where: { status: 'open', rule } });
