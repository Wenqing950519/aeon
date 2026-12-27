import assert from 'node:assert/strict';
import { test } from 'node:test';
import { islandFrame, islandSnapshot, newestIslandCue } from '../public/js/pages/overview-islands-data.mjs';

const now = Date.parse('2026-12-26T20:30:00Z');
const at = new Date(now).toISOString();
const latest = (recent = [], tasks = { open: 0, claimed: 0, done: 0 }) => ({ paused: false, tasks, recent });

function entry(seq, kind, data, options = {}) {
  return { seq, at, kind, data, actor: { kind: 'key' }, world_id: 'world', world_name: '採購世界', resident_name: '阿田', people: {}, ...options };
}

test('claimed totals come from the snapshot and do not imply observed resident activity', () => {
  const snapshot = islandSnapshot(latest([], { open: 4, claimed: 2, done: 11 }));
  assert.deepEqual(snapshot.counts, { open: 4, claimed: 2, done: 11 });
  assert.deepEqual(snapshot.events, []);
  assert.equal(newestIslandCue(null, snapshot, now), null);
  assert.equal(islandFrame(null, { now, time: 2, playing: true, reduced: false }).site, 'idle');
});

test('logged steps and closed tasks are shown separately and skipped tasks never celebrate', () => {
  const snapshot = islandSnapshot(latest([
    entry(9, 'lease_expired', { title: '巡查' }),
    entry(8, 'decision', { forced: true, action: { kind: 'pass' } }),
    entry(7, 'step', { action: { kind: 'commit' }, observation: { ok: false }, done: null }),
    entry(6, 'step', { action: { kind: 'quote', quantity: 2 }, done: null }),
    entry(5, 'step', { action: { kind: 'finish' }, done: 'finished' }),
  ]));
  assert.deepEqual(snapshot.events.map(({ label, action }) => [label, action]), [
    ['放回等待', null], ['略過', null], ['任務活動', null], ['任務活動', 'quote'], ['已完成', 'finish'],
  ]);
  assert.match(snapshot.events[3].text, /阿田詢問 2 單位/);
  assert.equal(newestIslandCue(null, snapshot, now).action, 'quote');
});

test('motion is bounded to new, recent, confirmed events and stops for reduced motion', () => {
  const old = entry(1, 'ruling', {}, { at: new Date(now - 60_000).toISOString() });
  const before = islandSnapshot(latest([old]));
  const finished = entry(2, 'assignment_reported', { title: '巡查' });
  const after = islandSnapshot(latest([finished, old]));
  assert.equal(newestIslandCue(null, before, now), null);
  assert.equal(newestIslandCue(after, after, now), null);
  const cue = newestIslandCue(before, after, now);
  const options = { now: now + 1000, time: 1, playing: true, reduced: false };
  assert.deepEqual(islandFrame(cue, options), {
    time: 1, phase: 1 / 3, site: 'signal', from: 'signal', action: 'finish', playing: true, reduced: false, compact: true,
  });
  assert.equal(islandFrame(cue, { ...options, now: now + 3100 }).action, 'idle');
  assert.equal(islandFrame(cue, { ...options, playing: false }).action, 'idle');
  assert.equal(islandFrame(cue, { ...options, reduced: true }).action, 'idle');
});
