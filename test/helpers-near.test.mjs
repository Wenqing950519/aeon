import assert from 'node:assert/strict';
import { test } from 'node:test';
import { languageOf } from '../src/core/identity.mjs';
import { addResidents, openBase, runningWorld } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

const NOBODY = { total: 0, comes: false, full: false, named: [] };
const states = ({ total, named }) => [total, ...named.map(({ label, state }) => `${label} ${state}`)];

test('a world says which connections could come for what waits, the one at work first', async (t) => {
  const base = openBase(t);
  const { id, residents } = await runningWorld(base, 2, { template: 'harbor' });
  const read = async () => (await base.must('GET', `/api/worlds/${id}`)).helpers;
  assert.deepEqual(await read(), NOBODY);

  await base.key({ type: 'host' }, 'host');
  await base.key({ type: 'life' }, 'daily');
  await base.key({ type: 'resident', resident_id: residents[0] }, 'one');
  const secret = await base.key({ type: 'all' }, 'any');
  assert.deepEqual(states(await read()), [2, 'any new', 'one new']);
  await successful(base.agent(secret, 'status'));
  assert.deepEqual(states(await read()), [2, 'any recent', 'one new']);
  assert.equal((await read()).comes, false, 'an AI that asked how things are has not promised to work');
  assert.equal((await read()).named[0].last_seen, null, 'an AI that is near does not make the page look new every time');
  base.clock.minutes(3);
  assert.deepEqual(states(await read()), [2, 'any away', 'one new']);
  assert.ok((await read()).named[0].last_seen);

  await successful(base.agent(secret, 'next'));
  base.clock.minutes(3);
  assert.deepEqual([(await read()).named[0].state, (await read()).comes], ['here', true], 'whoever holds a task goes on when it is done');
  await base.must('POST', `/api/keys/${(await read()).named[0].key_id}/revoke`);
  assert.deepEqual(states(await read()), [1, 'one new']);
});

test('nothing is said about helpers where nothing waits', async (t) => {
  const base = openBase(t);
  assert.equal((await base.must('GET', '/api/tasks/board')).helpers, null);
  const [resident] = await addResidents(base.ctx, 1);
  const { task } = await base.must('POST', '/api/tasks', { title: '寫一段介紹', brief: '介紹自己。', resident_id: resident });
  const { helpers } = await base.must('GET', `/api/tasks/${task.id}`);
  assert.deepEqual(helpers, NOBODY);
  await base.must('POST', `/api/tasks/${task.id}/cancel`);
  assert.equal((await base.must('GET', `/api/tasks/${task.id}`)).helpers, null);
});

// A connection that comes in after so many minutes each time, and what a page would say of it if something came up now.
async function comingAndGoing(base, scope) {
  const secret = await base.key(scope, 'any');
  const work = { title: '寫一段介紹', brief: '介紹紀元。' };
  return {
    secret,
    async comeAfter(operation, ...pauses) {
      for (const minutes of pauses) {
        base.clock.minutes(minutes);
        await successful(base.agent(secret, operation));
      }
    },
    async shown() {
      const { task } = await base.must('POST', '/api/tasks', work);
      const { helpers: { comes, named: [{ state, every }] } } = await base.must('GET', `/api/tasks/${task.id}`);
      await base.must('POST', `/api/tasks/${task.id}/cancel`);
      return [state, every, comes];
    },
    offer: async () => (await base.must('POST', '/api/tasks', work)).task.id,
  };
}

test('only a connection that keeps coming back by itself is said to come by itself', async (t) => {
  const base = openBase(t);
  const { secret, comeAfter, shown } = await comingAndGoing(base, { type: 'all' });

  await comeAfter('next', 0, 0, 0, 0);
  assert.deepEqual(await shown(), ['recent', null, false], 'asking often is not coming back');
  await comeAfter('next', 1, 9, 2);
  assert.deepEqual(await shown(), ['recent', null, false], 'a person who comes back now and then has no rhythm');
  await comeAfter('next', 20, 20);
  assert.deepEqual(await shown(), ['recent', null, false]);
  await comeAfter('next', 21);
  assert.deepEqual(await shown(), ['regular', 21, true]);
  base.clock.minutes(30);
  assert.deepEqual(await shown(), ['regular', 21, true], 'a little late is no reason to call it');
  base.clock.minutes(3);
  assert.deepEqual(await shown(), ['away', null, false], 'it has stopped coming');

  const [{ id: key }] = (await base.must('GET', '/api/keys')).keys;
  await comeAfter('next', 0, 15, 15, 15);
  assert.equal((await shown())[0], 'regular');
  const { secret: another } = await base.must('POST', `/api/keys/${key}/renew`, { cut_off: true });
  assert.deepEqual(await shown(), ['new', null, false], 'who knows where the new key goes');
  assert.equal((await base.agent(secret, 'next')).status, 401);
  await successful(base.agent(another, 'next'));
  assert.equal((await shown())[0], 'recent');
});

test('whoever only asks how things are is never said to come to work', async (t) => {
  const base = openBase(t);
  const watcher = await comingAndGoing(base, { type: 'all' });
  await watcher.comeAfter('status', 0, 5, 5, 5, 5, 5);
  assert.deepEqual(await watcher.shown(), ['recent', null, false], 'however even it comes');

  const worker = await comingAndGoing(base, { type: 'assignment' });
  await worker.comeAfter('next', 0);
  await worker.comeAfter('status', 5, 5, 5);
  assert.deepEqual(await worker.shown(), ['regular', 5, true], 'one that has asked for work only looks whether there is any');

  const task = await worker.offer();
  for (const slowly of [0, 1]) {
    await worker.comeAfter('status', 5);
    await worker.comeAfter('next', slowly);
    await worker.comeAfter('status', 5);
    await successful(base.agent(worker.secret, 'release', { task_id: task }));
    assert.deepEqual(await worker.shown(), ['regular', 5, true], 'it took what it was told of, and that says nothing about its rhythm');
  }
  await base.must('POST', '/api/aeon/pause', {});
  await worker.comeAfter('status', 5, 5);
  await base.must('POST', '/api/aeon/resume', {});
  assert.deepEqual(await worker.shown(), ['regular', 5, true], 'it was told to stop, because everything was paused');
  await worker.comeAfter('status', 5, 5);
  assert.deepEqual(await worker.shown(), ['recent', null, false], 'and now it heard of work and left without it');
  await worker.comeAfter('status', 5, 5, 5, 5);
  assert.deepEqual(await worker.shown(), ['recent', null, false], 'so it is one that only looks');
  await base.must('POST', `/api/tasks/${task}/cancel`);
  await worker.comeAfter('next', 5, 5, 5, 5);
  assert.deepEqual(await worker.shown(), ['regular', 5, true], 'until it asks for work again');
});

test('in daily life it is the same, and nobody is blamed for leaving when there was no place for them', async (t) => {
  const base = openBase(t);
  const [resident, other] = await addResidents(base.ctx, 2);
  const configure = (values) => base.must('POST', '/api/life', { residents: [resident], ...values });
  const { secret, comeAfter } = await comingAndGoing(base, { type: 'life', resident_id: resident });
  const state = async () => (await base.must('GET', `/api/residents/${resident}/life`)).helpers.named.find(({ label }) => label === 'any').state;
  await comeAfter('status', 0, 5, 5, 5, 5);
  assert.equal(await state(), 'recent');
  await connection(base, secret, 'any').next();
  await comeAfter('status', 5, 5, 5);
  assert.equal(await state(), 'regular');

  await base.must('POST', '/api/life', { residents: [resident, other], enabled: true, grant: 3 });
  await base.must('POST', '/api/life/parallelism', { parallelism: 1 });
  const elsewhere = connection(base, await base.key({ type: 'life', resident_id: other }), 'elsewhere');
  const held = await successful(elsewhere.next());
  await comeAfter('status', 5, 5);
  assert.equal(await state(), 'regular', 'all places were taken');
  await successful(elsewhere.yieldLife(held));
  await base.must('POST', '/api/aeon/pause', {});
  await comeAfter('status', 5, 5);
  await base.must('POST', '/api/aeon/resume', {});
  assert.equal(await state(), 'regular', 'everything was paused');
  await configure({ enabled: false });
  await comeAfter('status', 5, 5);
  assert.equal(await state(), 'regular', 'there was nothing to do');
  await configure({ enabled: true });
  await comeAfter('status', 5);
  assert.equal(await state(), 'regular');
  await comeAfter('status', 5);
  assert.equal(await state(), 'recent', 'it heard that the resident could be accompanied, and left');
});

test('where as many work as may at the same time, the next one has to wait', async (t) => {
  const base = openBase(t);
  const { id } = await runningWorld(base, 3, { template: 'harbor', parallelism: 1 });
  const helpers = async (path) => (await base.must('GET', path)).helpers;
  const [first, second] = await Promise.all(['one', 'two'].map((label) => base.key({ type: 'all' }, label)));
  const { task } = await successful(base.agent(first, 'next'));
  const { tasks } = await base.must('GET', `/api/worlds/${id}`);
  const other = tasks.find(({ status }) => status === 'open');
  const paths = [`/api/worlds/${id}`, `/api/tasks/${other.id}`, '/api/tasks/board'];
  for (const path of paths) {
    const { full, comes, named: [{ label, state }] } = await helpers(path);
    assert.deepEqual([full, comes, label, state], [true, true, 'one', 'here'], `the one inside makes room by itself: ${path}`);
  }
  assert.equal((await successful(base.agent(second, 'next'))).task, null, 'and so it is: there is nothing for the second one');
  const { task: alone } = await base.must('POST', '/api/tasks', { title: '寫一段介紹', brief: '介紹紀元。' });
  assert.equal((await helpers('/api/tasks/board')).full, false, 'a task that belongs to no world can still be taken');
  await base.must('POST', `/api/tasks/${alone.id}/cancel`);
  await successful(base.agent(first, 'release', { task_id: task.id }));
  for (const path of paths) assert.equal((await helpers(path)).full, false, path);
  await base.must('POST', `/api/worlds/${id}/pause`, {});
  assert.equal(await helpers(`/api/tasks/${other.id}`), null, 'nobody can take a task of a world that is paused');
});

test('whoever works somewhere else makes no room in a full world', async (t) => {
  const base = openBase(t);
  const { id, residents } = await runningWorld(base, 3, { template: 'harbor', parallelism: 1 });
  const read = async () => { const { full, comes, ...rest } = (await base.must('GET', `/api/worlds/${id}`)).helpers; return [full, comes, ...states(rest)]; };
  const inside = await base.key({ type: 'resident', resident_id: residents[0] }, 'inside');
  const outside = await base.key({ type: 'all' }, 'outside');
  const { task } = await successful(base.agent(inside, 'next'));
  await base.must('POST', '/api/tasks', { title: '寫一段介紹', brief: '介紹紀元。' });
  await successful(base.agent(outside, 'next'));
  assert.deepEqual(await read(), [true, false, 1, 'outside recent'], 'it cannot go on here when it is done there');
  await successful(base.agent(inside, 'release', { task_id: task.id }));
  assert.deepEqual(await read(), [false, true, 2, 'outside here', 'inside recent'], 'with a free place it can');
});

test('of two full worlds, only the one where it works gets a free place when it is done', async (t) => {
  const base = openBase(t);
  const { id: here, residents } = await runningWorld(base, 2, { template: 'harbor', parallelism: 1 });
  const { id: there } = await runningWorld(base, 0, { template: 'harbor', parallelism: 1, residents });
  const [one, two] = residents;
  await successful(base.agent(await base.key({ type: 'resident', resident_id: two, world_id: there }, 'there'), 'next'));
  const secret = await base.key({ type: 'resident', resident_id: one }, 'one');
  const { task } = await successful(base.agent(secret, 'next'));
  assert.equal((await base.store.get('tasks', { id: task.id })).world_id, here);
  const { helpers: { full, comes, ...rest } } = await base.must('GET', '/api/tasks/board');
  assert.deepEqual([full, comes, states(rest)], [true, false, [1, 'one recent']], 'what waits here is not for it, and what waits there has to wait for the other one');
});

test('daily life only counts connections that reach the resident and have steps left', async (t) => {
  const { base, id, detail } = await firstMorning(t);
  const { resident: other } = await base.must('POST', '/api/residents', { name: '小林' });
  await base.key({ type: 'all' }, 'tasks');
  await base.key({ type: 'life', resident_id: other.id }, 'elsewhere');
  await base.key({ type: 'life', resident_ids: [other.id, id] }, 'both');
  const { secret } = await base.must('POST', '/api/keys', { label: 'once', scope: { type: 'life' }, step_limit: 1 });
  assert.deepEqual(states((await detail()).helpers), [2, 'once new', 'both new']);
  const once = connection(base, secret, 'once', { resident_id: id });
  const packet = await successful(once.next());
  base.clock.minutes(3);
  assert.equal((await detail()).helpers.named[0].state, 'here');
  await once.read(packet, 'look', 'roster');
  assert.deepEqual(states((await detail()).helpers), [1, 'both new'], 'the last step of a connection was its last');
});

test('a connection that used its last step still comes back to finish it', async (t) => {
  const base = openBase(t);
  const [first, second] = await addResidents(base.ctx, 2);
  await base.must('POST', '/api/life', { residents: [first, second], enabled: true, grant: 5 });
  const { secret } = await base.must('POST', '/api/keys', { label: 'once', scope: { type: 'life' }, step_limit: 1 });
  const once = connection(base, secret, 'once', { resident_id: first });
  const helpers = async (id) => states((await base.must('GET', `/api/residents/${id}/life`)).helpers);
  const district = async () => states((await base.must('GET', '/api/life')).helpers);
  const begun = await successful(once.prepare(await successful(once.next()), 'look', 'roster'));
  base.clock.minutes(600);
  assert.deepEqual([await helpers(first), await helpers(second), await district()], [[1, 'once away'], [0], [1, 'once away']]);
  const again = await successful(once.next());
  await successful(once.prepare(again, 'look', undefined, { resume: true, kind: undefined, intent: undefined, reason: undefined }));
  await successful(once.commit({ ...again, action_id: begun.action_id }));
  assert.deepEqual([await helpers(first), await district()], [[0], [0]]);
});

test('the district names the connections that reach anybody in it', async (t) => {
  const base = openBase(t);
  const read = async () => (await base.must('GET', '/api/life')).helpers;
  assert.equal(await read(), null, 'nobody lives here');
  const [first, second] = await addResidents(base.ctx, 2);
  await base.must('POST', '/api/life', { residents: [first], enabled: true, grant: 5 });
  assert.deepEqual(await read(), NOBODY);
  await base.key({ type: 'all' }, 'tasks');
  const secret = await base.key({ type: 'life', resident_id: first }, 'one');
  await base.key({ type: 'life', resident_id: second }, 'other');
  assert.deepEqual(states(await read()), [2, 'other new', 'one new']);
  await successful(connection(base, secret, 'one', { resident_id: first }).next());
  base.clock.minutes(3);
  assert.deepEqual(states(await read()), [2, 'one here', 'other new']);
});

test('a resident writes in the language of their character, and without one in that of the district', () => {
  const speak = (persona, core = {}) => languageOf({ persona, core });
  for (const text of ['', '好奇', '喜歡 jazz', '123']) assert.equal(speak(text), 'Traditional Chinese', text);
  assert.equal(speak('', { role: '木匠' }), 'Traditional Chinese');
  for (const text of ['Curious', '好奇心が強い', '호기심이 많다', 'Curiosa']) assert.equal(speak(text), 'the language of the persona', text);
});
