// The list of recent things on the first page: which entries share a line, and where a line leads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeActivity } from '../public/js/activity.mjs';
import { placeOf, together } from '../public/js/pages/home-lines.mjs';

test('entries of one kind in a row share a line, but never across the last visit or two worlds', () => {
  const entry = (seq, kind, world = '_aeon') => ({ seq, kind, world_id: world, at: seq });
  const events = [entry(9, 'key_created'), entry(8, 'key_created'), entry(7, 'key_created'), entry(6, 'round_settled', 'a'), entry(5, 'round_settled', 'b'), entry(4, 'world_created', 'b'), entry(3, 'world_created', 'a'), entry(2, 'key_created')];
  const lines = together(events, (at) => at > 7).map((line) => line.map(({ seq }) => seq));
  assert.deepEqual(lines, [[9, 8], [7], [6], [5], [4, 3], [2]]);
});

test('a line of the news leads to what it is about, and nowhere once that is gone', () => {
  const about = (kind, more) => placeOf({ kind, world_id: '_aeon', world_name: null, resident_name: null, data: {}, ...more });
  assert.equal(about('resident_created', { resident_name: '春美', data: { resident_id: 'res_1' } }), '#/residents/res_1');
  assert.equal(about('resident_created', { data: { resident_id: 'res_1' } }), null);
  assert.equal(about('round_settled', { world_id: 'w1', world_name: '港口' }), '#/worlds/w1');
  assert.equal(about('round_settled', { world_id: 'w1' }), null);
  assert.equal(about('assignment_reported', { data: { task_id: 't1' } }), '#/tasks/t1');
  assert.equal(about('alert_raised', { world_id: 'w1', world_name: '港口' }), '#/alerts');
  assert.equal(about('key_connected'), '#/connect');
  assert.equal(about('settings_changed'), null);
});

test('an entry of a kind this version does not know is told all the same', () => {
  const told = (kind, who) => describeActivity({ kind, who, actor: {}, data: {} }, {}).text;
  for (const kind of ['constructor', '__proto__', 'from_a_later_version']) assert.deepEqual([told(kind, 'admin'), told(kind, 'ai')], ['有一筆新的紀錄', '有一筆新的紀錄'], kind);
});
