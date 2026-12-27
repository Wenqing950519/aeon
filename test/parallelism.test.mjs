import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventHash } from '../src/core/tx.mjs';
import { worldDetail } from '../src/core/views.mjs';
import { addResidents, openBase, reprint, runningWorld } from './helpers.mjs';
import { connection, successful } from './life-helpers.mjs';

const adjust = (base, path, parallelism) => base.must('POST', '/api/' + path + '/parallelism', { parallelism });
const status = (base, key) => successful(base.agent(key, 'status'));

test('a re-fingerprinted district ceiling must match its latest recorded change and be in range', async (t) => {
  const base = openBase(t);
  const restored = openBase(t);
  const original = await base.must('GET', '/api/aeon/export');
  await restored.must('POST', '/api/aeon/import', { backup: original });
  assert.equal((await restored.must('GET', '/api/life')).parallelism, 200);
  await adjust(base, 'life', 1);
  await adjust(base, 'life', 48);
  const recorded = await base.must('GET', '/api/aeon/export');
  const setting = (tables) => tables.settings.find((row) => row.key === 'district_parallelism');
  async function refuse(source, change) {
    const backup = structuredClone(source);
    await change(backup.tables);
    await reprint(backup);
    const answer = await restored.admin('POST', '/api/aeon/import', { backup, replace: true });
    assert.equal(answer.body.error?.code, 'invalid_backup');
    assert.equal((await restored.must('GET', '/api/life')).parallelism, 200);
  }
  await refuse(recorded, (tables) => { setting(tables).value = 1; });
  await refuse(recorded, (tables) => { tables.settings = tables.settings.filter((s) => s.key !== 'district_parallelism'); });
  await refuse(recorded, (tables) => tables.settings.push(setting(tables)));
  await refuse(original, (tables) => tables.settings.push(setting(recorded.tables)));
  for (const value of [0, 201, 1.5, '48']) {
    await refuse(recorded, async (tables) => {
      setting(tables).value = value;
      const event = tables.events.at(-1);
      event.data.parallelism = value;
      event.hash = await eventHash(event);
    });
  }
  recorded.tables.events.reverse();
  await reprint(recorded);
  await restored.must('POST', '/api/aeon/import', { backup: recorded, replace: true });
  assert.equal((await restored.must('GET', '/api/life')).parallelism, 48);
});

test('one district, 144 eligible residents, changing capacity never closes a life or removes its posts', async (t) => {
  const base = openBase(t);
  const profiles = Array.from({ length: 144 }, (_, i) => ({ name: 'River ' + i }));
  const { members } = await base.must('POST', '/api/eras/living/import', { version: 1, profiles });
  const residents = members.map((r) => r.id);
  await base.must('POST', '/api/life', { residents, grant: 3, enabled: true, social: true });
  const limit = (value) => adjust(base, 'life', value);
  for (const n of [0, -1, 201, 1.2]) await assert.rejects(limit(n));
  assert.equal((await limit(48)).parallelism, 48);
  const key = await base.key({ type: 'life' });
  const info = (await status(base, key)).life;
  assert.equal(info.ready, 144);
  assert.equal(info.slots, 48);
  assert.ok(info.rate_limit && info.rate_used);
  const a = connection(base, key, 'one');
  const first = await successful(a.next());
  const receipt = await a.read(first, 'post', 'roster', { publish: true });
  await successful(a.yieldLife(receipt));
  const before = await base.must('GET', '/api/life/board');
  assert.equal(before.participants, 144);
  assert.equal(before.posts.length, 1);
  await limit(2);
  const others = await Promise.all(residents.slice(1, 5).map((resident_id) => base.key({ type: 'life', resident_id })));
  const clients = others.map((k, i) => connection(base, k, 'group-' + i));
  const packets = await Promise.all(clients.map((client) => successful(client.next())));
  assert.equal(packets.filter((p) => p.status === 'busy').length, 2);
  const busy = packets.findIndex((p) => p.status === 'busy');
  const held = packets.flatMap((p, i) => p.status === 'ok' ? [i] : []);
  await limit(1);
  assert.equal((await successful(clients[held[0]].next())).generation, packets[held[0]].generation);
  assert.equal((await status(base, others[busy])).life.slots, 0);
  await successful(clients[held[0]].yieldLife(packets[held[0]]));
  assert.equal((await successful(clients[busy].next())).status, 'busy');
  await successful(clients[held[1]].yieldLife(packets[held[1]]));
  assert.equal((await successful(clients[busy].next())).status, 'ok');
  assert.deepEqual(await base.must('GET', '/api/life/board'), before);
  const district = await base.must('GET', '/api/life');
  assert.equal(district.residents.filter((p) => p.enabled).length, 144);
  assert.equal(district.parallelism, 1);
  base.clock.minutes(21);
  assert.equal((await successful(a.next())).status, 'ok');
  const backup = await base.must('GET', '/api/aeon/export');
  const restored = openBase(t);
  await restored.must('POST', '/api/aeon/import', { backup });
  assert.equal((await restored.must('GET', '/api/life')).parallelism, 1);
});

test('the limit of the district is for connected AIs: who carries answers by hand needs no place and takes none', async (t) => {
  const base = openBase(t);
  const residents = await addResidents(base.ctx, 4);
  await base.must('POST', '/api/life', { residents, enabled: true, grant: 5 });
  await adjust(base, 'life', 1);
  const key = await base.key({ type: 'life' }, 'one');
  const carry = async (id) => (await base.must('POST', `/api/residents/${id}/life/prompt`, {})).stage;
  const helpers = async (path) => (await base.must('GET', path)).helpers;
  const atWork = async () => (await base.must('GET', '/api/life')).residents.filter((row) => row.status === 'busy').length;

  assert.equal(await carry(residents[0]), 'choose');
  assert.deepEqual([await atWork(), (await status(base, key)).life.slots], [1, 1]);
  assert.equal((await helpers('/api/life')).full, false);
  const packet = await successful(connection(base, key, 'one').next());
  assert.equal(packet.status, 'ok', 'a person at work does not keep an AI out');
  assert.equal((await status(base, key)).life.slots, 0);
  assert.equal(await carry(residents[3]), 'choose', 'an AI at work does not keep a person out');
  assert.equal(await atWork(), 3);

  const free = residents.find((id) => ![residents[0], residents[3], packet.resident_id].includes(id));
  assert.equal((await helpers('/api/life')).full, true);
  assert.equal((await helpers(`/api/residents/${free}/life`)).full, true, 'nobody is promised who could not begin');
  await successful(connection(base, key, 'one').yieldLife(packet));
  assert.equal((await helpers('/api/life')).full, false);
  assert.equal((await helpers(`/api/residents/${free}/life`)).full, false);
});

test('world claims obey the local ceiling under a race, reductions drain and other worlds remain available', async (t) => {
  const base = openBase(t);
  const { id } = await runningWorld(base, 5, { template: 'harbor', parallelism: 2 });
  const path = 'worlds/' + id;
  const keys = await Promise.all(Array.from({ length: 4 }, () => base.key({ type: 'world', world_id: id })));
  const take = (key) => successful(base.agent(key, 'next')).then((r) => r.task);
  const tasks = await Promise.all(keys.map(take));
  const held = tasks.flatMap((task, i) => task ? [i] : []);
  assert.equal(held.length, 2);
  const blocked = keys[tasks.indexOf(null)];
  assert.equal((await status(base, blocked)).waiting.turn, 0);
  assert.equal((await take(keys[held[0]])).id, tasks[held[0]].id);
  const changed = await adjust(base, path, 1);
  assert.equal(changed.world.limits.parallelism, 1);
  assert.equal(changed.people.length, 5);
  assert.equal(changed.people.filter((p) => p.round_status === 'working').length, 2);
  await assert.rejects(adjust(base, path, 0));
  await assert.rejects(adjust(base, path, 145));
  const other = await runningWorld(base, 1, { template: 'harbor' });
  assert.ok(await take(await base.key({ type: 'world', world_id: other.id })));
  const release = (i) => successful(base.agent(keys[i], 'release', { task_id: tasks[i].id }));
  await release(held[0]);
  assert.equal(await take(blocked), null);
  await release(held[1]);
  assert.ok(await take(blocked));
  assert.equal((await adjust(base, path, 4)).world.limits.parallelism, 4);
  assert.ok(await take(keys[held[0]]));
});

test('multi-seat Chinese rulings reach validation with the same byte allowance via admin, agent and MCP', async (t) => {
  const base = openBase(t);
  const key = await base.key();
  const note = '證'.repeat(600);
  const responses = Object.fromEntries(Array.from({ length: 144 }, (_, i) => ['s' + String(i + 1).padStart(2, '0'), note]));
  const report = { private: responses, public: '開'.repeat(2000) };
  const args = { task_id: 'absent', report };
  assert.ok(new TextEncoder().encode(JSON.stringify(args)).length > 256 * 1024);
  assert.equal((await base.admin('POST', '/api/worlds/absent/host', report)).status, 404);
  assert.equal((await base.agent(key, 'report', args)).status, 404);
  const response = await base.handle(new Request('http://127.0.0.1:8800/mcp', {
    method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', 'mcp-protocol-version': '2025-11-25' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'submit_report', arguments: args } }),
  }));
  assert.equal(response.status, 200);
  assert.match(JSON.stringify(await response.json()), /not_found/);
});

test('describing a full roster reads in batches and orders s99 before s100', async (t) => {
  const base = openBase(t);
  const { members } = await base.must('POST', '/api/eras/living/import', { version: 1,
    profiles: Array.from({ length: 144 }, (_, i) => ({ name: 'Harbor ' + i })) });
  const { world } = await base.must('POST', '/api/worlds', { name: 'One place', template: 'harbor',
    residents: members.map(({ id }) => id), parallelism: 48 });
  const log = [];
  for (const op of ['list', 'get']) {
    const original = base.store[op];
    base.store[op] = (...args) => { log.push(args[0]); return original(...args); };
  }
  const data = await worldDetail(base.ctx, world.id);
  assert.ok(log.length < 24, String(log.length));
  assert.deepEqual(data.people.map((row) => row.resident_id), members.map((row) => row.id));
  assert.equal(data.world.limits.parallelism, 48);
});
