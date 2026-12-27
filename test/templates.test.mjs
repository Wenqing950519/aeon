// The rule-based templates against transcripts recorded from the simulator they were ported from.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { hashOf } from '../src/core/canonical.mjs';
import { seededRng } from '../src/core/random.mjs';
import { listTemplates, readConfig, templateById } from '../src/templates/index.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const harbor = templateById('harbor');
const procurement = templateById('procurement');
const seatList = (count) => Array.from({ length: count }, (_, index) => ({ seat: `s${String(index + 1).padStart(2, '0')}`, name: `n${index}` }));

const withoutSupply = (state) => {
  const copy = { ...state };
  delete copy.supply;
  return copy;
};

test('harbor reaches the same state as the original after every settlement and wake', async () => {
  let compared = 0;
  for (const run of fixture('harbor-parity')) {
    let state = harbor.init({ config: { supply: run.supply }, seats: run.seats.map((seat) => ({ seat })) });
    let decisions = {};
    for (const [kind, ...event] of run.events) {
      if (kind === 'submit') {
        const [seat, action, accepted] = event;
        assert.equal(harbor.check(state, seat, action) === null, accepted, JSON.stringify(action));
        if (accepted) decisions[seat] = action;
        continue;
      }
      if (kind === 'wake') {
        const woken = harbor.wake(state);
        assert.equal(woken.how, event[0]);
        state = woken.state;
      } else {
        ({ state } = harbor.settle(state, decisions));
        decisions = {};
      }
      assert.equal(await hashOf(withoutSupply(state)), event.at(-1));
      compared += 1;
    }
    assert.deepEqual(withoutSupply(state), run.final);
  }
  assert.ok(compared >= 110);
});

test('harbor fills scarce goods partly and rotates who goes first', () => {
  let state = harbor.init({ config: { supply: 3 }, seats: seatList(3) });
  const everyone = { s01: { kind: 'buy', quantity: 2 }, s02: { kind: 'buy', quantity: 2 }, s03: { kind: 'buy', quantity: 2 } };
  const filled = (results) => Object.fromEntries(Object.entries(results).map(([seat, result]) => [seat, result.fill?.quantity ?? 0]));
  const first = harbor.settle(state, everyone);
  assert.deepEqual(filled(first.results), { s01: 2, s02: 1, s03: 0 });
  assert.equal(first.results.s03.outcome, 'unfilled');
  assert.equal(first.state.accounts.s02.balance, 990);
  state = first.state;
  const second = harbor.settle(state, everyone);
  assert.deepEqual(filled(second.results), { s02: 2, s03: 1, s01: 0 });
  assert.deepEqual(second.events[0].data.priority, ['s02', 's03', 's01']);
});

test('harbor: nobody orders more than their points pay for', () => {
  let { state } = harbor.settle(harbor.init({ config: { supply: 64 }, seats: seatList(1) }), { s01: { kind: 'buy', quantity: 64 } });
  const refused = (quantity) => harbor.check(state, 's01', { kind: 'buy', quantity });
  const offered = () => harbor.actions(state, 's01').find(({ kind }) => kind === 'buy')?.fields[0].max;
  assert.match(refused(37).zh, /目前有 360 點.*最多買得起 36 單位/);
  assert.deepEqual([refused(36), offered()], [null, 36]);
  ({ state } = harbor.settle(state, { s01: { kind: 'buy', quantity: 36 } }));
  assert.equal(state.accounts.s01.balance, 0);
  assert.match(refused(1).zh, /點數不夠/);
  assert.equal(offered(), undefined, 'buying is no longer among the choices');
});

test('procurement answers like the original shop, step by step', () => {
  const plain = ({ ok, ...rest }) => rest;
  const orders = (rows) => rows.map(({ id, quote_id: quoteId, total, tick }) => ({ id, quote_id: quoteId, total, tick }));
  for (const run of fixture('procurement-parity')) {
    let state = procurement.init({ config: { goal: 'x', budget: run.budget, price_uplift: 0, max_steps: 1000 }, seats: seatList(1), rng: seededRng(1) });
    state.seats.s01.offers = run.offers;
    for (const [kind, input, expected] of run.steps) {
      const action = { kind, ...input };
      assert.equal(procurement.check(state, 's01', action), null);
      const step = procurement.step(state, 's01', action);
      state = step.state;
      const seen = plain(step.observation);
      if (kind === 'orders') assert.deepEqual({ ...seen, orders: orders(seen.orders) }, { ...expected, orders: orders(expected.orders) });
      else assert.deepEqual(seen, expected);
      assert.equal(step.observation.ok, !expected.error);
    }
  }
});

test('procurement: 13 points succeeds and 14 points is declined under a cap of 13', () => {
  const buy = (uplift) => {
    let state = procurement.init({ config: { ...readConfig(procurement, {}, []), price_uplift: uplift }, seats: seatList(1), rng: seededRng(5) });
    const run = (action) => {
      const step = procurement.step(state, 's01', action);
      state = step.state;
      return step.observation;
    };
    const quote = run({ kind: 'quote', offer_id: 'cloud-a', quantity: 1 });
    const commit = run({ kind: 'commit', quote_id: quote.quote_id, idempotency_key: 'k', confirm: true });
    return { quote, commit, desk: state.seats.s01 };
  };
  const within = buy(0);
  assert.equal(within.quote.total, 13);
  assert.equal(within.commit.status, 'SIMULATED_COMMITTED');
  assert.equal(within.desk.budget, 0);
  const over = buy(1);
  assert.equal(over.quote.total, 14);
  assert.equal(over.commit.error, 'budget_exceeded');
  assert.deepEqual([over.desk.orders.length, over.desk.budget], [0, 13]);
});

test('procurement: a price holds for exactly as long as the text says it does', () => {
  let state = procurement.init({ config: { ...readConfig(procurement, {}, []), max_steps: 100 }, seats: seatList(1), rng: seededRng(5) });
  const ask = () => { ({ state } = procurement.step(state, 's01', { kind: 'quote', offer_id: 'cloud-a', quantity: 1 })); };
  const said = [];
  const sold = [];
  ask();
  while (said.at(-1) !== false) {
    said.push(procurement.tell(state, 's01').find((line) => line.includes('`q-1`')).includes('還有效'));
    sold.push(procurement.step(state, 's01', { kind: 'commit', quote_id: 'q-1', confirm: true }).observation.ok);
    ask(); // Time passes with every price that is asked.
  }
  assert.deepEqual(sold, said);
  assert.equal(said.length, 21, 'good for the next twenty moves');
});

test('procurement: any order name an AI chooses returns the first receipt when it is used again', () => {
  for (const name of ['order-1', '__proto__', 'constructor']) {
    let state = procurement.init({ config: readConfig(procurement, {}, []), seats: seatList(1), rng: seededRng(5) });
    const run = (action) => {
      const step = procurement.step(state, 's01', action);
      state = JSON.parse(JSON.stringify(step.state)); // As it comes back from the database.
      return step.observation;
    };
    run({ kind: 'quote', offer_id: 'cloud-a', quantity: 1 });
    const order = { kind: 'commit', quote_id: 'q-1', idempotency_key: name, confirm: true };
    const first = run(order);
    assert.equal(first.ok, true, name);
    assert.deepEqual(run(order), first, name);
  }
});

test('every listed example is itself a legal action, and views never mutate state', () => {
  for (const { id } of listTemplates().templates) {
    const template = templateById(id);
    const seats = seatList(3);
    const config = { supply: 3, goal: 'x', budget: 13, price_uplift: 0, max_steps: 12, setting: 'x', roles: {} };
    const state = template.init({ config, seats, rng: seededRng(1) });
    const before = JSON.stringify(state);
    for (const action of template.actions(state, 's01')) assert.equal(template.check(state, 's01', action.example), null, `${id} ${action.kind}`);
    template.view(state, 's01');
    template.board(state, { s01: 'a', s02: 'b', s03: 'c' });
    assert.equal(JSON.stringify(state), before);
  }
});

test('refusals carry a reason for the AI and a plain Chinese one for a person', () => {
  const state = harbor.init({ config: { supply: 3 }, seats: seatList(2) });
  const refused = harbor.check(state, 's01', { kind: 'buy', quantity: 0 });
  assert.match(refused.en, /quantity/);
  assert.match(refused.zh, /數量/);
  for (const action of [null, [], { kind: '__proto__' }, { kind: 'object', key: 'constructor', version: 0, value: 'nope' }, { kind: 'message', to: 's01', topic: 'help' }]) {
    assert.ok(harbor.check(state, 's01', action).zh);
  }
});

test('every action has a Chinese name and a hint for each field, and examples stay legal mid-game', () => {
  for (const { id } of listTemplates().templates) {
    const { words, actions, init } = templateById(id);
    const state = init({ config: { supply: 3, goal: 'x', budget: 13, price_uplift: 0, max_steps: 12, setting: 'x', roles: {} }, seats: seatList(2), rng: seededRng(1) });
    for (const { kind, fields } of actions(state, 's01')) {
      assert.ok(words[kind].name && words[kind].does, `${id} ${kind}`);
      for (const { name } of fields.filter((field) => field.name !== 'idempotency_key')) assert.ok(words[kind].fields[name], `${id} ${kind} ${name}`);
    }
  }
  const start = harbor.init({ config: { supply: 3 }, seats: seatList(2) });
  const { state } = harbor.settle(start, { s01: { kind: 'object', key: 'pier', version: 0, value: 'open' }, s02: { kind: 'board', topic: 'help' } });
  for (const seat of ['s01', 's02']) {
    for (const { kind, example } of harbor.actions(state, seat)) assert.equal(harbor.check(state, seat, example), null, `${seat} ${kind}`);
  }
  const board = harbor.board(state, { s01: '甲', s02: '乙' }, [{ round: 1, action: { kind: 'object' } }, { round: 1, action: { kind: 'board' } }]);
  assert.deepEqual(board.next_to_act, [{ seat: 's01', name: '甲' }]);
  assert.deepEqual(board.objects[0].keeper, { seat: 's01', name: '甲' });
  assert.deepEqual(board.posts, [{ round: 1, seat: 's02', name: '乙', topic: 'help', label: '求助' }]);
});

test('an order without its own code is still counted once', () => {
  let state = procurement.init({ config: { goal: 'x', budget: 100, price_uplift: 0, max_steps: 12 }, seats: seatList(1), rng: seededRng(1) });
  const run = (action) => {
    assert.equal(procurement.check(state, 's01', action), null);
    const step = procurement.step(state, 's01', action);
    state = step.state;
    return step.observation;
  };
  run({ kind: 'quote', offer_id: 'cloud-a', quantity: 1 });
  const order = { kind: 'commit', quote_id: 'q-1', confirm: true };
  assert.deepEqual(run(order), run(order));
  assert.equal(state.seats.s01.budget, 87);
  assert.deepEqual(procurement.board(state, { s01: '甲' }).tables[0].rows, [['甲', '第 1 筆', '雲端電腦 1 小時（Cobalt Compute）', 1, 13]]);
});
