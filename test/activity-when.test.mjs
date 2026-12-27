import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boundsOf, dateOf } from '../public/js/pages/activity-when.mjs';

const NOW = new Date(2026, 11, 27, 9, 30); // half past nine in the morning, wherever the test runs
const at = (...moment) => new Date(...moment).toISOString();

test('a day of the activity log is a day of the person who looks', () => {
  assert.deepEqual(boundsOf('yesterday', NOW), { since: at(2026, 11, 26), until: at(2026, 11, 26, 23, 59, 59, 999) });
  assert.deepEqual(boundsOf('2026-12-20', NOW), { since: at(2026, 11, 20), until: at(2026, 11, 20, 23, 59, 59, 999) });
  assert.deepEqual(boundsOf('2026-02-28', NOW), { since: at(2026, 1, 28), until: at(2026, 1, 28, 23, 59, 59, 999) });
});

test('a day that is not over yet has no end, so what happens now still comes in', () => {
  assert.deepEqual(boundsOf('today', NOW), { since: at(2026, 11, 27) });
  assert.deepEqual(boundsOf('2026-12-27', NOW), { since: at(2026, 11, 27) });
  assert.deepEqual(boundsOf('week', NOW), { since: at(2026, 11, 21) });
});

test('anything that is no day leaves the log whole', () => {
  for (const day of [undefined, null, '', 'tomorrow', '27/12/2026', '2026-12']) assert.deepEqual(boundsOf(day, NOW), {}, String(day));
});

test('a date is written the way a date field writes it', () => {
  assert.deepEqual([dateOf(0, NOW), dateOf(1, NOW), dateOf(27, NOW), dateOf(361, NOW)], ['2026-12-27', '2026-12-26', '2026-11-30', '2025-12-31']);
});
