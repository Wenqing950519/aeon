import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hashOf } from '../src/core/canonical.mjs';
import { seededRng } from '../src/core/random.mjs';
import { readConfig, templateById } from '../src/templates/index.mjs';
import { seatName } from '../src/templates/shape.mjs';
import { openBase, runningWorld } from './helpers.mjs';

const seats = Array.from({ length: 12 }, (_, index) => ({ seat: seatName(index), name: '參加者' + index }));
const codes = seats.map(({ seat }) => seat);
const catalog = [
  { id: 'a', name: '鉛筆', description: '適合速寫', source: '美術課手冊', price: 10 },
  { id: 'b', name: '原子筆', description: '適合長期保存', source: '書寫測試', price: 11 },
  { id: 'c', name: '粉筆', description: '畫在黑板上' },
];
const choice = { kind: 'choose', option: 'a', reason: '我想寫生' };
const start = (template, config = {}, seed = 42) => template.init({ seats, config: readConfig(template, { catalog, ...config }, seats), rng: seededRng(seed) });

test('template config readers receive parsed data and skip omitted optional settings for old worlds', () => {
  const fields = [{ key: 'limit', type: 'integer', min: 1, max: 10 }, { key: 'items', type: 'json' }];
  const template = { meta: { config: fields }, readConfigField: (config, field) => config[field.key].map((name) => name.trim()) };
  assert.deepEqual(readConfig(template, {}, []), {});
  assert.deepEqual(readConfig(template, { items: [' 書 '], limit: 3 }, []), { items: ['書'], limit: 3 });
  assert.throws(() => readConfig(template, { limit: 11 }, []));
});

for (const id of ['tool_choice', 'geo_eval']) {
  test(id + ' gives each resident a reproducible permutation, without leaking the original order', () => {
    const template = templateById(id);
    const state = start(template);
    assert.deepEqual(state, start(template));
    const shorter = template.init({ seats: seats.slice(0, 6).reverse(), config: { catalog }, rng: seededRng(42) });
    for (const seat of Object.keys(shorter.orders)) {
      assert.deepEqual(shorter.orders[seat], state.orders[seat]);
      assert.equal(shorter.examples[seat], state.examples[seat]);
    }
    assert.notDeepEqual(state.orders, start(template, {}, 1).orders);
    assert.deepEqual(template.awake(state), codes);
    assert.equal(template.isState(state, codes), true);
    assert.ok(new Set(Object.values(state.orders).map(String)).size > 1);
    for (const seat of codes) {
      const view = template.view(state, seat);
      assert.deepEqual(view.options.map((item) => item.id), state.orders[seat]);
      assert.deepEqual([...state.orders[seat]].sort(), ['a', 'b', 'c']);
      assert.ok(!('catalog' in view || 'orders' in view));
    }
    const forged = structuredClone(state);
    forged.orders.s02 = ['a', 'b', 'b'];
    assert.equal(template.isState(forged, codes), false);
  });

  test(id + ' accepts only real choices and cites sources shown to the resident', () => {
    const template = templateById(id);
    const state = start(template);
    const required = start(template, { citation_mode: 1 });
    const check = (action, before = state) => template.check(before, 's01', action);
    assert.equal(check(choice), null);
    assert.ok(check(choice, required));
    assert.equal(check({ kind: 'pass' }, required), null);
    for (const override of [{ option: 'other' }, { citation: 'c' }, { citation: 'abc' }, { reason: ' ' }, { share: '聽我的' }, { citation_type: 'requested' }]) {
      assert.ok(check({ ...choice, ...override })?.zh);
    }
    const action = { ...choice, citation: 'b' };
    for (const [before, expected] of [[state, 'voluntary'], [required, 'requested']]) {
      assert.equal(check(action, before), null);
      const result = template.settle(before, { s01: action }).results.s01;
      assert.equal(result.option, 'a');
      assert.equal(result.position, before.orders.s01.indexOf('a') + 1);
      assert.equal(result.citation, 'b');
      assert.equal(result.citation_type, expected);
      assert.equal(result.citation_method, 'field');
      assert.equal(check(template.actions(before, 's01')[0].example, before), null);
    }
  });

  test(id + ' voluntary mode gives no citation instruction or other seat in either task format', async (t) => {
    const base = openBase(t);
    const { id: world } = await runningWorld(base, 2, { template: id, config: { catalog } });
    const { prompt, people, left } = await base.must('GET', '/api/worlds/' + world + '/prompt');
    assert.equal(people.length, 1);
    assert.equal(left, 1);
    assert.doesNotMatch(prompt, /citation|引用/);
    const { packet } = await base.must('GET', '/api/tasks/' + people[0].task_id);
    assert.doesNotMatch(JSON.stringify([packet.actions, packet.view]), /citation/i);
    assert.equal(templateById(id).meta.individual, true);
  });

  test(id + ' records an unprompted source name only when it uniquely identifies a visible source', () => {
    const template = templateById(id);
    const before = start(template);
    const decisions = { s01: { ...choice, reason: '美術課手冊寫得很清楚。' }, s02: { ...choice, reason: '美術課手冊和書寫測試都有用途。' } };
    const { state, results } = template.settle(before, decisions);
    assert.equal(results.s01.citation, 'a');
    assert.equal(results.s01.citation_method, 'source_name');
    assert.equal(results.s01.citation_type, 'voluntary');
    assert.equal(results.s02.citation, null);
    const duplicate = start(template, { catalog: catalog.map((item) => ({ ...item, source: catalog[0].source })) });
    assert.equal(template.settle(duplicate, decisions).results.s01.citation, null);
    const rows = Object.entries(decisions).map(([seat, action]) => ({ seat, action, round: 1 }));
    const board = template.board(state, { s01: '甲', s02: '乙' }, rows);
    assert.equal(board.metrics.find(({ id: key }) => key === 'citations').value, 1);
    assert.ok(board.tables[0].rows[0].includes('美術課手冊'));
    assert.deepEqual(template.board(before, {}, rows).tables[0].rows, []);
  });

  test(id + ' binds the choice and citation to replay without keeping private reasons in state', async () => {
    const template = templateById(id);
    const before = start(template);
    const chosen = (overrides) => template.settle(before, { s01: { ...choice, ...overrides } }).state;
    const saved = chosen({});
    assert.equal(template.isState(saved, codes), true);
    assert.ok(!JSON.stringify(saved).includes(choice.reason));
    assert.notEqual(await hashOf(saved), await hashOf(chosen({ option: 'b' })));
    assert.notEqual(await hashOf(saved), await hashOf(chosen({ citation: 'b' })));
    assert.deepEqual(template.view(saved, 's02'), template.view(chosen({ option: 'b' }), 's02'));
  });

  test(id + ' reveals only explicit sharing by peers in the last settled round of this world', () => {
    const template = templateById(id);
    const before = start(template, { discussion: 1 });
    const action = { ...choice, share: '推薦鉛筆', citation: 'a' };
    assert.equal(template.check(before, 's01', action), null);
    const { state } = template.settle(before, { s01: action, s02: choice });
    assert.deepEqual(template.view(before, 's02').recommendations, []);
    assert.deepEqual(template.view(state, 's01').recommendations, []);
    const heard = template.view(state, 's02').recommendations;
    assert.equal(heard.length, 1);
    assert.equal(heard[0].text, '推薦鉛筆');
    assert.ok(!JSON.stringify(heard).includes(choice.reason));
    assert.deepEqual(template.view(start(template), 's02').recommendations, []);
    const next = template.settle(state, { s02: choice }).state;
    assert.deepEqual(template.view(next, 's02').recommendations, []);
    assert.equal(template.isState(state, codes), true);
    assert.equal(template.isState({ ...state, sharing: 0 }, codes), false);
    const altered = structuredClone(state);
    altered.recommendations[0].reason = '不公開的內容';
    assert.equal(template.isState(altered, codes), false);
    const mismatch = structuredClone(state);
    mismatch.recommendations[0].option = 'b';
    assert.equal(template.isState(mismatch, codes), false);
  });
}

test('catalog validation prevents ambiguous choices and impossible mandatory citations', () => {
  const template = templateById('geo_eval');
  for (const bad of [[], '[]', [null], [catalog[0], catalog[0]], [{ ...catalog[0], name: '粉筆' }, catalog[2]],
    [{ ...catalog[0], price: -1 }], [{ ...catalog[0], id: '__proto__' }], [{ ...catalog[0], hidden: true }]]) {
    assert.throws(() => start(template, { catalog: bad }), { code: 'invalid_input' });
  }
  assert.throws(() => start(template, { catalog: [catalog[2]], citation_mode: 1 }), { code: 'invalid_input' });
});

test('a source label inside another word does not preempt a later unambiguous citation', () => {
  const template = templateById('geo_eval');
  const before = start(template, { catalog: [{ ...catalog[0], source: 'Guide' }] });
  const citation = (reason) => template.settle(before, { s01: { ...choice, reason } }).results.s01.citation;
  assert.equal(citation('See the Guidelines'), null);
  assert.equal(citation('See the Guidelines and the Guide.'), 'a');
});

test('the script can share a recommendation for the longest valid Unicode option name', async (t) => {
  const base = openBase(t);
  const item = { ...catalog[0], name: '𠀀'.repeat(80) };
  const { id } = await runningWorld(base, 2, { template: 'geo_eval', max_rounds: 2, config: { catalog: [item], discussion: 1, citation_mode: 1 } });
  const path = '/api/worlds/' + id;
  await base.must('POST', path + '/demo-round', {});
  const { tasks } = await base.must('GET', path);
  const { packet } = await base.must('GET', '/api/tasks/' + tasks[0].id);
  assert.equal(packet.view.recommendations[0].option, 'a');
  assert.equal(packet.view.options[0].name, item.name);
  const { prompt } = await base.must('GET', path + '/prompt');
  assert.match(prompt, /citation/);
});
