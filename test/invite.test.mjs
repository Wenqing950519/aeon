// 讓 AI 連進來: one request makes the connection and lets the residents it is for begin, or it does nothing at all.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeActivity } from '../public/js/activity.mjs';
import { sayBack, toRequest } from '../public/js/pages/connect-words.mjs';
import { ORIGIN, addResidents, openBase } from './helpers.mjs';
import { connection, firstMorning, successful } from './life-helpers.mjs';

globalThis.location = { hostname: 'localhost' }; // The page asks where it is as soon as it is loaded.
const { newCode } = await import('../public/js/pages/connect-detail.mjs');

const lifeOf = (base, id) => base.store.get('lives', { resident_id: id });
const eventsOf = async (base) => (await base.must('GET', '/api/aeon/events')).events.map(({ kind }) => kind);
const forOne = (id, more) => ({ request_id: 'r1', label: '甲', days: 30, scope: { type: 'life', resident_id: id }, step_limit: 5, start: { residents: [id], steps: 5 }, ...more });
const tradeFor = (base, code) => base.handle(new Request(`${ORIGIN}/agent/v1/connect`, { method: 'POST', body: JSON.stringify({ code }) }));

test('a connection that cannot be made leaves nobody with steps, however often it is tried', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const before = await eventsOf(base);
  const broken = [{ label: '   ' }, { label: undefined }, { days: 0 }, { step_limit: 0 }, { scope: { type: 'life', resident_id: 'res_nobody' } }];
  for (const more of [...broken, ...broken]) assert.ok((await base.admin('POST', '/api/keys', forOne(id, more))).status >= 400, JSON.stringify(more));
  assert.equal(await lifeOf(base, id), null);
  assert.deepEqual(await eventsOf(base), before);
  assert.equal(await base.store.count('keys', {}), 0);
});

test('the same request sent again makes no second connection and gives no more steps, but a code that works', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const lost = await base.must('POST', '/api/keys', forOne(id));
  const again = await base.must('POST', '/api/keys', forOne(id));
  assert.equal(again.key.id, lost.key.id);
  assert.equal(await base.store.count('keys', {}), 1);
  assert.deepEqual([(await lifeOf(base, id)).granted, (await lifeOf(base, id)).remaining], [5, 5]);
  assert.equal((await tradeFor(base, lost.code)).status, 404, 'the code that reached nobody opens nothing');
  assert.equal((await tradeFor(base, again.code)).status, 200);

  const late = await base.admin('POST', '/api/keys', forOne(id));
  assert.deepEqual([late.status, late.body.error.code], [409, 'key_in_use'], 'nobody is cut off by a request that arrives late');
  assert.equal((await base.agent(again.secret, 'status')).status, 200);
});

test('two of the same request at the same moment make one connection', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const made = await Promise.all([1, 2, 3].map(() => base.must('POST', '/api/keys', forOne(id))));
  assert.equal(new Set(made.map(({ key }) => key.id)).size, 1);
  assert.equal((await lifeOf(base, id)).granted, 5);
  const answers = await Promise.all(made.map(({ code }) => tradeFor(base, code)));
  assert.deepEqual(answers.map(({ status }) => status).toSorted((a, b) => a - b), [200, 404, 404]);
});

test('a request with other content is another one, and without a name every request is', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const label = async (more) => (await base.must('POST', '/api/keys', forOne(id, more))).key.label;
  assert.deepEqual([await label(), await label({ label: '乙' }), await label({ request_id: undefined }), await label({ request_id: undefined })], ['甲', '乙', '甲', '甲']);
  assert.equal(await base.store.count('keys', {}), 4);
  assert.equal((await lifeOf(base, id)).granted, 5, 'whoever has steps gets none again');
});

test('steps go only to those who cannot do anything yet, and only to those the connection is for', async (t) => {
  const base = openBase(t);
  const [fresh, stopped, spent, going, free, busy, other] = await addResidents(base.ctx, 7);
  const set = (id, more) => base.must('POST', '/api/life', { residents: [id], ...more });
  await set(stopped, { enabled: false, grant: 2 });
  await set(spent, { enabled: true });
  await set(going, { enabled: true, grant: 3 });
  await set(free, { enabled: true, continuous: true });
  await set(busy, { enabled: true, grant: 1 });
  const visitor = connection(base, await base.key({ type: 'life', resident_id: busy }), 'tool', { resident_id: busy });
  await successful(visitor.prepare(await successful(visitor.next()), 'last', 'roster'));

  const ids = [fresh, stopped, spent, going, free, busy];
  const send = (more) => base.admin('POST', '/api/keys', { label: '甲', scope: { type: 'life', resident_ids: ids }, start: { residents: ids, steps: 4 }, ...more });
  assert.equal((await send()).status, 200);
  const lives = await Promise.all(ids.map((id) => lifeOf(base, id)));
  assert.deepEqual(lives.map(({ enabled, remaining }) => [enabled, remaining]), [[true, 4], [true, 4], [true, 4], [true, 3], [true, 0], [true, 0]]);
  assert.ok(lives.at(-1).owner, 'an AI at work goes on');

  for (const more of [{ start: { residents: [other], steps: 4 } }, { scope: { type: 'all' } }]) {
    const answer = await send(more);
    assert.deepEqual([answer.status, answer.body.error.code], [403, 'life_scope']);
  }
  for (const start of [{ residents: ids }, { residents: [], steps: 4 }, { residents: ids, steps: 0 }, 5]) assert.equal((await send({ start })).status, 422);
  assert.equal(await lifeOf(base, other), null);
});

// What the form says before the button is pressed, held against what the server then does.
async function say(base, values) {
  const choices = { worlds: [], residents: (await base.must('GET', '/api/life')).residents };
  const all = { type: 'life', label: '甲', person: 'any', steps: 5, days: 30, ...values };
  const made = await base.must('POST', '/api/keys', toRequest(choices, all, crypto.randomUUID()));
  return { said: sayBack(choices, all), ...made };
}

// Goes on until there is nothing left to choose, and tells how often that was.
async function walk(visitor) {
  for (let count = 0; count < 9; count += 1) {
    const packet = await successful(visitor.next());
    if (packet.status !== 'ok') return [count, packet.status];
    const { status, body } = await visitor.prepare(packet, `${packet.generation}-${count}`, undefined, { kind: 'reflect' });
    if (status !== 200) return [count, body.error.code];
    await successful(visitor.commit(body));
  }
  return 'without end';
}

test('whoever begins can choose as often as the form says and no more, whatever was set before', async (t) => {
  const base = openBase(t);
  const set = (id, more) => base.must('POST', '/api/life', { residents: [id], ...more });
  // What was set before, and how many steps there are after asking for three.
  const before = {
    'without a limit once': [3, (id) => set(id, { enabled: true, continuous: true })],
    'fewer than now': [3, (id) => set(id, { enabled: true, grant: 2 })],
    'more than now': [5, (id) => set(id, { enabled: true, grant: 5 })],
    'asleep until tomorrow': [3, async (id) => {
      await set(id, { enabled: true, grant: 3 });
      const visitor = connection(base, await base.key({ type: 'life', resident_id: id }), 'evening', { resident_id: id });
      await visitor.read(await successful(visitor.next()), 'sleep', undefined, {}, { kind: 'rest', minutes: 1440 });
    }],
  };
  for (const [name, [total, prepare]] of Object.entries(before)) {
    for (const endless of [false, true]) {
      const [id] = await addResidents(base.ctx, 1);
      await prepare(id);
      await set(id, { enabled: false });
      const { said, secret, key } = await say(base, { person: id, steps: 3, endless });
      assert.equal(/就可以開始活動，.*? (\d) 步/.exec(said)[1], String(total), said);
      assert.equal(said.includes('「不限步數」會關掉'), name === 'without a limit once');
      assert.deepEqual(await walk(connection(base, secret, 'visitor')), [endless ? total : 3, 'budget_end'], name);
      await base.must('POST', `/api/keys/${key.id}/revoke`);
      const another = connection(base, await base.key({ type: 'life', resident_id: id }), 'another');
      assert.deepEqual(await walk(another), [endless ? 0 : total - 3, 'budget_end'], `${name}: nothing goes on by itself`);
    }
  }
});

test('a connection without a limit leaves the residents their own: they stop when their steps are used up', async (t) => {
  const base = openBase(t);
  const [id] = await addResidents(base.ctx, 1);
  const { said, secret, key, recipes } = await say(base, { person: id, endless: true, steps: 2 });
  assert.match(said, /不限次數。建立之後，居民1就可以開始活動，先給 2 步，用完就停。/);
  assert.equal(key.step_limit, null);
  assert.equal(Boolean((await lifeOf(base, id)).continuous), false, 'whether a resident goes on without end is not for a connection to say');
  const texts = recipes.flatMap(({ steps }) => steps.map(({ copy }) => copy ?? '')).join('\n');
  assert.doesNotMatch(texts, /最多走 \d+ 步|--max-steps/);
  assert.match(texts, /你就是.*去休息，或步數用完，就停/);

  const first = connection(base, secret, 'first', { resident_id: id });
  await first.read(await successful(first.next()), 'one', 'roster');
  await base.must('POST', `/api/keys/${key.id}/revoke`);
  const second = connection(base, await base.key({ type: 'life' }), 'second');
  await successful(second.yieldLife(await second.read(await successful(second.next()), 'two', 'roster')));
  assert.equal((await successful(second.next({ request_id: 'more' }))).status, 'budget_end', 'taking the connection back leaves nothing that runs without end');
});

test('the activity log says how many steps are left, and never that somebody without a limit has none', async (t) => {
  const { base, key, configure } = await firstMorning(t, { steps: 1 });
  const latest = async (wanted) => {
    const event = (await base.must('GET', '/api/activity')).entries.find(({ kind }) => kind === wanted);
    return describeActivity(event, []).text;
  };
  assert.equal(await latest('life_configured'), '澄可以活動，還有 1 步');
  const one = await key('one');
  await one.read(await successful(one.next()), 'first', 'roster');
  assert.equal(await latest('life_committed'), '澄走完一步，還有 0 步');
  await configure({ continuous: true });
  assert.equal(await latest('life_configured'), '澄可以活動，不限步數');
  await one.read(await successful(one.next()), 'second', 'roster');
  assert.equal(await latest('life_committed'), '澄走完一步');
});

test('the form says how many steps there are, and gives as many as it says', async (t) => {
  const base = openBase(t);
  const [fresh, going] = await addResidents(base.ctx, 2);
  await base.must('POST', '/api/life', { residents: [going], enabled: true, grant: 3 });
  const { said, key } = await say(base, { person: 'group', residents: [fresh, going], steps: 6 });
  assert.match(said, /陪居民1、居民2過日子，最多選 6 次。建立之後，居民1就可以開始活動，先給 6 步。/);
  assert.equal(key.step_limit, 6);
  assert.deepEqual([(await lifeOf(base, fresh)).remaining, (await lifeOf(base, going)).remaining], [6, 3]);
  assert.match((await say(base, { person: going, steps: 5 })).said, /最多選 5 次。居民2還有 3 步，用完就停。/);
});

test('an AI that came in after the window was opened is not cut off without a word', async (t) => {
  const base = openBase(t);
  const made = await base.must('POST', '/api/keys', { label: '甲', scope: { type: 'all' } });
  const opened = (await base.must('GET', '/api/keys')).keys[0]; // What the window goes by: nobody is in yet.
  const api = { post: async (path, body) => {
    const { status, body: answer } = await base.admin('POST', `/api${path}`, body ?? {});
    if (status !== 200) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
    return answer;
  } };
  const asked = [];
  const press = (answer) => newCode(api, opened, async () => { asked.push(answer); return answer; });

  const first = await press(true);
  assert.deepEqual([asked.length, first.key.id], [0, made.key.id], 'with nobody there, nobody is asked');
  assert.equal((await base.agent(first.secret, 'status')).status, 200);
  assert.equal(await press(false), null);
  assert.equal((await base.agent(first.secret, 'status')).status, 200, 'the AI goes on when the person says no');
  const moved = await press(true);
  assert.equal(asked.length, 2);
  assert.equal((await base.agent(first.secret, 'status')).body.error.code, 'invalid_key');
  assert.equal((await tradeFor(base, moved.code)).status, 200);
});
