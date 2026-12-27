import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describeAction } from '../public/js/activity.mjs';
import { hashOf } from '../src/core/canonical.mjs';
import { rngFor } from '../src/core/engine.mjs';
import { readConfig, templateById } from '../src/templates/index.mjs';
import { openBase, runningWorld, world } from './helpers.mjs';

const seats = [{ seat: 's01' }, { seat: 's02' }];
const names = { s01: '小明', s02: '大華' };
const store = templateById('procurement');
const harbor = templateById('harbor');
const init = (template, options = {}, people = seats, seed = 17) =>
  template.init({ config: readConfig(template, options, people), seats: people, rng: rngFor(seed, 'init') });

test('worlds without new settings keep their original seed-17 state hashes', async () => {
  assert.equal(await hashOf(init(harbor)), 'cf58fa9476a95ccc9f83ccaf360be4359ea4c86f75e2222593addcf318d0a09d');
  assert.equal(await hashOf(init(store)), 'cb02f44eb2081201f242c469bfa5aae96550310efd6c56228b2a3333d246272b');
  const listed = store.step(init(store), 's01', { kind: 'catalog' });
  const quoted = store.step(listed.state, 's01', { kind: 'quote', offer_id: 'cloud-a', quantity: 1 });
  const bought = store.step(quoted.state, 's01', { kind: 'commit', quote_id: 'q-1', confirm: true });
  assert.equal(await hashOf(bought.state), '1d103aae7a21256387e3aecd6473f285081aecd9697fd229026192d2ea922668');
});

test('a first-release harbor can continue a round after restore and still replay', async (t) => {
  const base = openBase(t);
  const backup = JSON.parse(readFileSync(new URL('./fixtures/legacy-aeon.json', import.meta.url)));
  const [prior] = backup.tables.worlds;
  await base.must('POST', '/api/aeon/import', { backup });
  const path = `/api/worlds/${prior.id}`;
  await base.must('POST', `${path}/demo-round`, {});
  assert.ok((await world(base, prior.id)).state.last_round > prior.state.last_round);
  const record = await base.must('GET', `${path}/export`);
  assert.equal((await base.must('POST', '/api/verify', record)).ok, true);
});

const item = { id: 'shop-a', vendor: '山風', label: '電池', base: 100, fee: 2, stock: 1, details: '五號四入' };
const catalog = [item, ...[105, 110, 115].map((base) => ({ id: `cell-${base}`, label: '電池', vendor: `溪水${base}`, base }))];
const purchase = { goal: '選購電池', budget: 120, price_uplift: 3, quote_ttl: 1, catalog };
const topics = ['新貨到港', '運費優惠'];
const market = { price: 400, topics };
const browse = (state, seat) => store.step(state, seat, { kind: 'catalog' }).observation.offers;

test('custom lists shuffle independently per seat, with exact prices and stable positions across price variants', () => {
  const people = Array.from({ length: 12 }, (_, index) => ({ seat: `s${index + 1}` }));
  const order = (options, group, seed) => {
    const state = init(store, options, group, seed);
    return people.map(({ seat }) => browse(state, seat).map((offer) => offer.id));
  };
  const shown = order(purchase, people);
  assert.ok(new Set(shown.map(String)).size > 1);
  assert.deepEqual(shown, order({ ...purchase, price_uplift: 0 }, [...people].reverse()));
  assert.notDeepEqual(shown, order(purchase, people, 18));
  const observed = browse(init(store, purchase), 's02');
  assert.equal(observed.length, 4);
  for (const { id, base, fee = 0 } of catalog) assert.equal(observed.find((offer) => offer.id === id).total, base + fee + 3);
});

test('custom quotes expire on the configured clock, stock stays private and names follow the catalog', () => {
  const state = init(store, purchase);
  const action = { kind: 'quote', offer_id: item.id, quantity: 1 };
  const first = store.step(state, 's01', action);
  assert.equal(first.observation.expires_tick, 2);
  assert.match(store.tellStep({ action, observation: first.observation }), /電池.*山風/);
  const read = { kind: 'catalog' };
  const listed = store.step(state, 's01', read);
  assert.match(store.tellStep({ action: read, observation: listed.observation }), /五號四入/);
  const buy = { kind: 'commit', quote_id: first.observation.quote_id, confirm: true };
  const second = store.step(first.state, 's01', action);
  assert.equal(store.step(second.state, 's01', buy).observation.error, 'quote_expired');
  const bought = store.step(first.state, 's01', buy);
  assert.equal(bought.observation.remaining_budget, 15);
  assert.equal(store.step(bought.state, 's01', action).observation.error, 'unavailable');
  assert.equal(store.step(bought.state, 's02', action).observation.total, 105);
  assert.match(store.view(bought.state, 's01').orders[0].product, /電池.*山風/);
  assert.match(store.board(bought.state, names).tables[0].rows[0][2], /電池.*山風/);
  assert.match(store.tell(bought.state, 's01').join(''), /電池.*山風/);
  assert.equal(store.isState(bought.state, Object.keys(names)), true);
  bought.state.seats.s01.offers[0].id = 'foreign';
  assert.equal(store.isState(bought.state, Object.keys(names)), false);
});

test('harbor charges the configured price and uses the same allowed topics in checks, messages and posts', () => {
  const state = init(harbor, market);
  const buy = { kind: 'buy', quantity: 2 };
  const board = { kind: 'board', topic: topics[0] };
  const message = { kind: 'message', to: 's02', topic: topics[1] };
  assert.match(describeAction(board), /新貨到港/);
  assert.match(describeAction(message, names), /大華.*運費優惠/);
  assert.equal(harbor.view(state, 's01').price, 400);
  assert.ok(harbor.check(state, 's01', { ...buy, quantity: 3 }));
  assert.ok(harbor.check(state, 's01', { ...message, topic: 'help' }));
  for (const action of [buy, board, message]) assert.equal(harbor.check(state, 's01', action), null);
  const posted = harbor.settle(state, { s01: buy, s02: board }).state;
  assert.equal(posted.accounts.s01.balance, 200);
  assert.ok(!harbor.actions(posted, 's01').some(({ kind }) => kind === 'buy'));
  assert.equal(harbor.board(posted, names).posts[0].label, topics[0]);
  const received = harbor.settle(posted, { s01: message }).state;
  assert.match(harbor.tell(received, 's02', names).join(''), /運費優惠/);
  assert.equal(harbor.isState(received, Object.keys(names)), true);
  assert.equal(harbor.isState({ ...received, topics: ['help'] }, Object.keys(names)), false);
});

test('a full roster shares long specifications and preserves idempotent receipts within the world row size', () => {
  const people = Array.from({ length: 144 }, (_, index) => ({ seat: `s${String(index + 1).padStart(2, '0')}` }));
  const products = Array.from({ length: 24 }, (_, index) => ({ ...item, id: String(index).padStart(40, 'a'), stock: 10000, details: '字'.repeat(500) }));
  const state = init(store, { catalog: products }, people);
  assert.equal(store.isState(state, people.map(({ seat }) => seat)), true);
  assert.equal(JSON.stringify(state).split(products[0].details).length, 25);
  assert.equal(browse(state, 's144').length, 24);
  assert.throws(() => init(store, { catalog: products, max_steps: 60 }, people), { code: 'invalid_input' });
  const config = { catalog: products.map((product) => ({ ...product, details: '字'.repeat(200) })), max_steps: 60, budget: 100000 };
  let current = init(store, config, people);
  const orders = [];
  let shortened = 0;
  for (let i = 0; i < 30; i++) {
    const quote = store.step(current, 's01', { kind: 'quote', offer_id: products[0].id, quantity: 1 });
    const buy = { kind: 'commit', quote_id: quote.observation.quote_id, confirm: true, idempotency_key: String(i).padStart(120, '字') };
    if (store.check(quote.state, 's01', buy)) {
      delete buy.idempotency_key;
      shortened += 1;
    }
    assert.equal(store.check(quote.state, 's01', buy), null);
    const result = store.step(quote.state, 's01', buy);
    orders.push({ buy, receipt: result.observation });
    current = result.state;
    if (i === 1) {
      const [first] = orders;
      assert.deepEqual(store.step(current, 's01', first.buy).observation, first.receipt);
      assert.equal(store.step(current, 's01', { ...buy, idempotency_key: first.buy.idempotency_key }).observation.error, 'idempotency_conflict');
    }
  }
  assert.ok(shortened > 0 && shortened < 30);
  assert.equal(store.check(current, 's01', orders[0].buy), null);
  const full = { ...current, seats: Object.fromEntries(people.map(({ seat }) => [seat, current.seats.s01])) };
  assert.ok(Buffer.byteLength(JSON.stringify({ state: full, config })) < 1_950_000);
  assert.equal(store.isState(full, people.map(({ seat }) => seat)), true);
});

test('a custom market refuses duplicate, malformed, unsafe or out-of-range settings', () => {
  const invalidItems = [{ id: 'constructor' }, { id: 'two words' }, { base: -1 }, { stock: 1.5 }, { fee: 100001 }, { category: 'invalid' }, { extra: true }, { vendor: '' }];
  for (const offers of [[], [null], [item, item], ...invalidItems.map((bad) => [{ ...item, ...bad }])]) {
    assert.throws(() => readConfig(store, { catalog: offers }, seats), { code: 'invalid_input' });
  }
  assert.throws(() => readConfig(store, { quote_ttl: 0 }, seats), { code: 'invalid_input' });
  for (const options of [{ price: 0 }, { price: 1001 }, { topics: [] }, { topics: ['校對', ' 校對 '] }, { topics: ['__proto__'] }]) {
    assert.throws(() => readConfig(harbor, options, seats), { code: 'invalid_input' });
  }
});

test('custom markets work in copied prompts, scripted play, replay and backup restore', async (t) => {
  const base = openBase(t);
  for (const [template, config] of [['harbor', market], ['procurement', { ...purchase, catalog: [{ ...item, category: 'travel' }] }]]) {
    const { id } = await runningWorld(base, 2, { template, config, max_rounds: 1 });
    const path = `/api/worlds/${id}`;
    const [task] = (await base.must('GET', path)).tasks;
    for (const route of [`${path}/prompt`, `/api/tasks/${task.id}/prompt`]) {
      const { prompt } = await base.must('GET', route);
      if (template === 'harbor') {
        assert.match(prompt, /每單位 400 點/);
        assert.match(prompt, /新貨到港/);
        assert.doesNotMatch(prompt, /每單位 10 點|help/);
      } else {
        assert.match(prompt, /選購電池/);
        assert.doesNotMatch(prompt, /shop-b/);
      }
    }
    await base.must('POST', `${path}/demo-round`, {});
    const { state } = await world(base, id);
    if (template === 'procurement') assert.equal(state.seats.s01.orders[0].total, 105);
    const record = await base.must('GET', `${path}/export`);
    assert.equal((await base.must('POST', '/api/verify', record)).ok, true);
    const other = openBase(t);
    await other.must('POST', '/api/aeon/import', { backup: await base.must('GET', '/api/aeon/export') });
    assert.deepEqual((await world(other, id)).state, state);
  }
});
