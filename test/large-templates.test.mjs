import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seededRng } from '../src/core/random.mjs';
import { forPeople, namesOf } from '../src/core/seats.mjs';
import { checkSeatCount, readConfig, templateById } from '../src/templates/index.mjs';
import { isSeatName, seatName } from '../src/templates/shape.mjs';

const seats = Array.from({ length: 144 }, (_, index) => ({
  seat: seatName(index), resident_id: 'resident-' + index, name: 'Resident ' + (index + 1),
}));
const codes = seats.map(({ seat }) => seat);
const names = Object.fromEntries(seats.map(({ seat, name }) => [seat, name]));
const start = (template, fields = {}) => template.init({ config: readConfig(template, fields, seats), seats, rng: seededRng(29) });

test('seat codes remain canonical and human-readable across 99 and 100', async () => {
  assert.equal(codes[0], 's01');
  assert.equal(codes[11], 's12');
  assert.equal(codes.at(-1), 's144');
  assert.equal(new Set(codes).size, 144);
  assert.ok(codes.every(isSeatName));
  for (const code of ['s00', 's001', 's099', 's145', 's1440', 'constructor', 's100x']) assert.equal(isSeatName(code), false);
  const calls = [];
  const store = { async list(table, query) {
    calls.push(table);
    if (table === 'seats') return seats.toReversed();
    assert.deepEqual(new Set(query.where.id.in), new Set(seats.map((s) => s.resident_id)));
    return seats.map((s) => ({ id: s.resident_id, name: s.name }));
  } };
  const mapping = await namesOf(store, 'world');
  assert.deepEqual(Object.keys(mapping), codes);
  assert.deepEqual(calls, ['seats', 'residents']);
  assert.equal(forPeople('s10 s100 s144 s1440', mapping), 'Resident 10 Resident 100 Resident 144 s1440');
});

test('every template accepts the full roster, in numerical order, and rejects a 145th seat', () => {
  for (const id of ['harbor', 'freeform', 'procurement', 'tool_choice', 'geo_eval']) {
    const template = templateById(id);
    checkSeatCount(template, seats.length);
    assert.throws(() => checkSeatCount(template, seats.length + 1));
    const state = start(template, id === 'freeform' ? { setting: 'Hall' } : {});
    assert.deepEqual(template.awake(state), codes);
    assert.equal(template.isState(state, codes), true);
  }
  assert.equal(templateById('procurement').meta.seats.default, 1);
});

test('a purchase only copies the acting desk even in a full roster', () => {
  const shop = templateById('procurement');
  const before = start(shop);
  const { state } = shop.step(before, 's144', { kind: 'quote', quantity: 1, offer_id: 'cloud-a' });
  assert.equal(before.seats.s144.steps, 0);
  assert.equal(state.seats.s144.steps, 1);
  assert.equal(state.seats.s01, before.seats.s01);
  assert.equal(state.seats.s100, before.seats.s100);
});

test('the 144th resident shares a market and can send a private notice to the 100th', () => {
  const market = templateById('harbor');
  const initial = start(market, { supply: 1 });
  const result = market.settle(initial, {
    s99: { kind: 'buy', quantity: 1 }, s100: { kind: 'buy', quantity: 1 }, s144: { kind: 'message', to: 's100', topic: 'ready' },
  });
  assert.equal(result.results.s99.outcome, 'filled');
  assert.equal(result.results.s100.outcome, 'unfilled');
  assert.deepEqual(result.events[0].data.priority, codes);
  assert.equal(market.view(result.state, 's100', names).notices.at(-1).sender, 's144');
  assert.equal(market.view(result.state, 's10', names).notices.length, 0);
  assert.equal(market.board(result.state, names).charts[1].series.at(-1).seat, 's144');
});

test('broadcasts in a full market do not keep a second copy of every delivered notice forever', () => {
  const market = templateById('harbor');
  const posts = Object.fromEntries(codes.map((code) => [code, { kind: 'board', topic: 'offer' }]));
  let state = start(market);
  for (let turn = 1; turn <= 4; turn++) {
    state = market.settle(state, posts).state;
    assert.equal(market.view(state, 's144', names).notices.length, 143);
    assert.equal(market.isState(state, codes), true);
    assert.ok(new TextEncoder().encode(JSON.stringify(state)).length < 1_500_000);
  }
  assert.equal(market.board(state, names).metrics.find((row) => row.id === 'posts').value, 576);
});

test('private roles, speech and outcomes stay at the right seats in a full hosted world', () => {
  const room = templateById('freeform');
  const state = start(room, { setting: 'Hall', roles: { 'resident-143': 'speaker' } });
  const decisions = { s144: { kind: 'intent', do: 'Wave', say: 'Secret', to: 's100' } };
  const ruling = { public: 'Hello', private: { s144: 'Result' } };
  assert.equal(room.checkRuling(state, ruling), null);
  const intents = room.hostView(state, decisions).intents;
  assert.equal(intents.length, 144);
  assert.equal(intents.at(-1).role, 'speaker');
  const settled = room.settle(state, decisions, null, ruling).state;
  assert.equal(room.view(settled, 's144').your_outcomes[0].text, 'Result');
  assert.equal(room.view(settled, 's100').messages[0].text, 'Secret');
  assert.equal(room.view(settled, 's10').messages.length, 0);
  assert.equal(room.view(settled, 's100').your_role, null);
  assert.equal(room.view(settled, 's100').your_outcomes.length, 0);
});

test('a verbose 144-person world keeps the latest private results without inflating its storage row', () => {
  const room = templateById('freeform');
  const roles = Object.fromEntries(seats.map(({ resident_id }) => [resident_id, '角'.repeat(500)]));
  let state = start(room, { setting: 'Town', roles });
  const history = [];
  const decisions = Object.fromEntries(codes.map((seat) => [seat, { kind: 'intent', do: 'Talk', say: '語'.repeat(400) }]));
  for (let round = 1; round <= 8; round++) {
    const replies = Object.fromEntries(codes.map((seat) => [seat, seat.padEnd(600, '答')]));
    const ruling = { public: 'Town meeting', private: replies };
    state = room.settle(state, decisions, null, ruling).state;
    history.push(...codes.map((seat) => ({ round, seat, action: decisions[seat] })));
    const row = JSON.stringify({ state, roles });
    assert.ok(new TextEncoder().encode(row).length < 1_850_000);
    assert.equal(room.isState(state, codes), true);
    assert.deepEqual(room.view(state, 's144').your_outcomes.at(-1), { round, text: replies.s144 });
  }
  const report = room.board(state, names, history);
  assert.equal(report.metrics.find((entry) => entry.id === 'messages').value, 144 * 8);
  assert.deepEqual(report.charts[0].series[0].values, Array(144).fill(8));
});
