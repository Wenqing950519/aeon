import test from 'node:test';
import assert from 'node:assert/strict';
import { actorPose, cameraView, stageClock } from '../public/islands/actors-motion.mjs';
import { demoCue } from '../public/islands/actors-cues.mjs';

const story = { from: 'market', site: 'signal', action: 'finish', phase: 0, time: 0, playing: true };
const desktop = { width: 1440, height: 900, top: 72, bottom: 168 };
const mobile = { width: 390, height: 844, top: 64, bottom: 220 };

test('the resident crosses both bridges with a stop for the event at the destination', () => {
  const start = actorPose(story);
  const middle = actorPose({ ...story, phase: .4 });
  const end = actorPose({ ...story, phase: 1 });

  assert.ok(start.point[0] < -5);
  assert.ok(Math.abs(middle.point[0]) < 2);
  assert.ok(middle.walking);
  assert.ok(end.point[0] > 5);
  assert.equal(end.walking, false);
  assert.equal(end.action, 'finish');
  assert.equal(actorPose({ ...story, phase: .4 }).action, 'idle');
});

test('idle hides the resident and reduced motion places it at the destination', () => {
  assert.equal(actorPose({ ...story, action: 'idle' }), null);
  assert.equal(actorPose({ ...story, site: 'idle' }), null);
  const still = actorPose({ ...story, phase: .2, reduced: true });
  assert.deepEqual(still.point, actorPose({ ...story, phase: 1 }).point);
  assert.equal(still.walking, false);
  assert.equal(still.action, 'finish');
});

test('consecutive events at the market stay at the same spot', () => {
  const stayed = { ...story, from: 'market', site: 'market', action: 'quote' };
  const before = actorPose(stayed);
  const after = actorPose({ ...stayed, phase: .7 });
  assert.deepEqual(before.point, after.point);
  assert.equal(before.walking, false);
  assert.equal(after.action, 'quote');
});

test('the market approach uses the narrow path between its stall and foreground tree', () => {
  const arrival = { ...story, from: 'tower', site: 'market', action: 'catalog' };
  const approach = Array.from({ length: 60 }, (_, i) => actorPose({ ...arrival, phase: i / 100 }))
    .filter(({ point }) => point[1] < -2.4 && point[1] > -3.55);
  assert.ok(approach.length > 0);
  assert.ok(approach.every(({ point }) => point[0] < -6.1));
});

test('the illustrated demo amount is shown only on arrival in the public example', () => {
  const live = { ...story, phase: 1 };
  const demo = { ...live, demoStep: 3 };
  assert.equal(demoCue(live, actorPose(live)), null);
  assert.equal(demoCue({ ...demo, compact: true }, actorPose(demo)), null);
  assert.equal(demoCue(demo, actorPose({ ...demo, phase: .4 })), null);
  assert.deepEqual(demoCue(demo, actorPose(demo)), { text: '3,100 點', icon: 'coin' });
  assert.equal(demoCue({ ...demo, demoStep: null }, actorPose(demo)), null);
});

test('the compact view holds the archipelago, and mobile tracks a resident in transit', () => {
  const start = actorPose(story);
  const moving = { ...story, phase: .65 };
  const desktopView = cameraView(story, desktop, start, 0);
  const mobileStart = cameraView(story, mobile, start, 0);
  const mobileTravel = cameraView(moving, mobile, actorPose(moving), 0);
  const compact = cameraView({ ...story, compact: true }, mobile, start, 0);

  assert.ok(desktopView.span >= 27 && desktopView.span <= 30);
  assert.ok(mobileStart.span < desktopView.span * .6);
  assert.ok(mobileStart.x < -5 && mobileTravel.x > 0);
  assert.ok(compact.span >= 27 && Math.abs(compact.x) < .1);
});

test('the fallback uses the original orthographic camera orientation', () => {
  const view = cameraView(story, desktop, actorPose(story), 12, true);
  assert.equal(view.yaw, 0);
  assert.equal(view.pitch, 34 * Math.PI / 180);
});

test('mobile opens wide, moves closer and returns to the wide view at the loop seam', () => {
  const opening = { ...story, from: 'tower', site: 'tower', action: 'start' };
  const close = { ...opening, phase: .75 };
  const ending = { ...opening, phase: 1, action: 'done' };
  assert.equal(cameraView(opening, mobile, actorPose(opening), 0).span,
    cameraView(ending, mobile, actorPose(ending), 0).span);
  assert.ok(cameraView(close, mobile, actorPose(close), 0).span < 13);
});

test('ambient motion resumes after pause and continues across a playback loop', () => {
  const clock = stageClock();
  assert.equal(clock({ ...story, time: 38 }), 0);
  assert.ok(Math.abs(clock({ ...story, time: 38.1 }) - .1) < 1e-9);
  const beforePause = clock({ ...story, time: .02 });
  assert.ok(beforePause > .1);
  assert.equal(clock({ ...story, time: .02, playing: false }), beforePause);
  assert.equal(clock({ ...story, time: 12, playing: false }), beforePause);
  assert.equal(clock({ ...story, time: 12 }), beforePause);
  assert.equal(clock({ ...story, time: 13, reduced: true }), 0);
});
