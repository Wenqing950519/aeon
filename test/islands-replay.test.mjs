import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReplayFeed } from '../public/islands/replay-feed.mjs';
import { createReplayPlayer } from '../public/islands/replay-player.mjs';
import { validateReplay } from '../public/islands/replay-schema.mjs';
import { makeStory } from '../public/islands/replay-story.mjs';

const assignment = (edition) => ({ version: 1, edition, demo: false, kind: 'assignment', events: ['start', 'report', 'done'] });
const demo = { version: 1, edition: 1, demo: true, kind: 'procurement', events: ['start', 'catalog', 'quote', 'quote', 'commit', 'orders', 'finish', 'done'] };

test('validates the public boundary and accepts only the exact demonstration', () => {
  assert.deepEqual(validateReplay(demo), demo);
  assert.deepEqual(validateReplay(assignment(Number.MAX_SAFE_INTEGER)), assignment(Number.MAX_SAFE_INTEGER));
  const bad = [
    JSON.stringify(demo), null, [], { ...demo, version: 2 }, { ...demo, edition: 1.2 }, { ...demo, edition: 0 },
    { ...demo, edition: Number.MAX_SAFE_INTEGER + 1 }, { ...demo, leaked: '台北市秘密地址' }, { ...demo, demo: 1 },
    { ...demo, kind: 'constructor' }, { ...demo, kind: 'harbor' }, { ...demo, events: ['start', 'quote', 'done'] },
    { ...assignment(1), events: ['start', 'done'] }, { ...assignment(1), events: ['start', 'pass', 'done'] },
    { ...assignment(1), events: ['start', 'report', 'start', 'done'] },
    { ...assignment(1), events: ['start', { action: 'report', note: '秘密' }, 'done'] },
    { ...assignment(1), events: Object.assign(new Array(3), { 0: 'start', 2: 'done' }) },
  ];
  for (const item of bad) assert.equal(validateReplay(item), null, `Accepted ${JSON.stringify(item)}`);
  const source = assignment(2);
  const safe = validateReplay(source);
  source.events[1] = 'private';
  assert.deepEqual(safe, assignment(2));
});

test('uses fixed fiction for the demonstration and only public decisions for real stories', () => {
  const story = makeStory(validateReplay(demo));
  const ending = story.events.at(-1);
  assert.equal(story.title, '台北飛大阪，哪張票更便宜？');
  assert.equal(story.events.length, 8);
  assert.equal(ending.at + ending.duration, 40);
  assert.deepEqual([...new Set(story.events.map(({ site }) => site))], ['tower', 'market', 'signal']);
  assert.match(story.events[0].text, /我是小嶼/);
  assert.match(story.events[1].text, /八點.*2,900 點.*十點.*3,100 點/);
  assert.match(story.events[2].text, /八點.*300 點.*3,200 點/);
  assert.match(story.events[3].text, /十點.*免手續費.*3,100 點/);
  assert.ok(story.events.slice(1, 4).every(({ text }) => text.length <= 28));
  assert.match(ending.text, /省下 \d+ 點/);
  const real = makeStory(validateReplay({ ...demo, demo: false }));
  assert.doesNotMatch(JSON.stringify(real), /小嶼|大阪|300|省下/);
  assert.deepEqual(real.events.map(({ action }) => action), demo.events);
});

test('the demonstration log records facts separately from the player narration', () => {
  const story = makeStory(validateReplay(demo));
  for (const event of story.events) {
    assert.ok(event.log);
    assert.notEqual(event.log, event.text);
    assert.doesNotMatch(event.log, /小嶼|我/);
  }
  assert.match(story.events[2].log, /08:00.*2,900.*300.*3,200/);
  assert.match(story.events[3].log, /10:00.*3,100.*免手續費/);
  assert.match(story.events[5].log, /1 筆.*400 點/);
  assert.ok(makeStory(validateReplay({ ...demo, demo: false })).events.every((event) => !Object.hasOwn(event, 'log')));
});

function playerHarness(initial = {}) {
  let view;
  let stage;
  let callback;
  let paints = 0;
  const player = createReplayPlayer({
    ...initial,
    render: (state) => { view = state; },
    paint: (frame) => { stage = frame; paints += 1; },
    requestFrame: (next) => { callback = next; return 1; },
    cancelFrame: () => { callback = undefined; },
  });
  player.setVisible(true);
  const frame = (now) => {
    const next = callback;
    callback = undefined;
    next(now);
  };
  return { player, frame, view: () => view, stage: () => stage, paints: () => paints, scheduled: () => Boolean(callback) };
}

test('queues only higher editions without resetting the playhead during pause or seek', () => {
  const { player, frame, view, stage, scheduled } = playerHarness();
  assert.equal(view().status, 'loading');
  player.reportError();
  assert.equal(view().status, 'error');
  player.setReplay(demo, 'online');
  assert.equal(view().playing, true);
  player.toggle();
  player.seek(20);
  player.setReplay(assignment(3), 'online');
  player.setReplay(assignment(2), 'online');
  player.setReplay(assignment(5), 'online');
  assert.equal(scheduled(), false);
  assert.equal(view().status, 'pending');
  assert.equal(view().story.edition, 1);
  assert.equal(view().time, 20);
  assert.equal(stage().from, 'market');
  assert.equal(stage().site, 'signal');
  assert.ok(stage().phase > 0 && stage().phase < 1);
  player.reportError();
  assert.equal(view().status, 'offline');
  player.setReplay(assignment(5), 'online');
  assert.equal(view().status, 'pending');
  player.seek(view().duration - 0.25);
  player.setSpeed(2);
  player.toggle();
  frame(1000);
  frame(1250);
  assert.equal(view().status, 'online');
  assert.equal(view().story.edition, 5);
  assert.equal(view().time, 0.25);
});

test('reduced motion starts paused and hidden time consumes no frames', () => {
  const { player, frame, view, stage, paints, scheduled } = playerHarness({ reduced: true });
  player.setReplay(demo, 'file');
  assert.equal(view().status, 'file');
  assert.equal(view().playing, false);
  assert.equal(scheduled(), false);
  player.toggle();
  frame(1000);
  frame(2000);
  assert.equal(view().time, 1);
  assert.equal(stage().reduced, true);
  player.setVisible(false);
  assert.equal(scheduled(), false);
  const lastPaints = paints();
  player.setSpeed(1.5);
  assert.equal(paints(), lastPaints);
  player.setVisible(true);
  frame(60000);
  frame(61000);
  assert.equal(view().time, 2.5);
  player.setReduced(false);
  player.setReduced(true);
  assert.equal(view().playing, false);
  assert.equal(scheduled(), false);
  assert.equal(stage().reduced, true);
  player.destroy();
  assert.equal(scheduled(), false);
});

test('only the fixed demonstration exposes its step to the stage', () => {
  const preview = playerHarness({ reduced: true });
  assert.equal(preview.stage().demoStep, null);
  preview.player.setReplay(demo, 'online');
  for (const [index, event] of preview.view().story.events.entries()) {
    preview.player.seek(event.at);
    assert.equal(preview.stage().demoStep, index);
  }
  const live = playerHarness({ reduced: true });
  live.player.setReplay({ ...demo, demo: false }, 'online');
  live.player.seek(7);
  assert.equal(live.stage().demoStep, null);
});

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('polls only the public resource, times out without overlap, and recovers after hidden work was canceled', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  const received = [];
  let errors = 0;
  const feed = createReplayFeed({
    url: './islands/latest.json',
    request: (url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      calls.push({ url, options, resolve });
    }),
    onReplay: (...args) => received.push(args),
    onError: () => { errors += 1; },
  });
  context.after(() => feed.destroy());
  feed.setVisible(true);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].url, './islands/latest.json');
  const { method, credentials, cache, redirect, signal } = calls[0].options;
  assert.deepEqual([method, credentials, cache, redirect], ['GET', 'omit', 'no-store', 'error']);
  feed.setVisible(true);
  assert.equal(calls.length, 1);
  context.mock.timers.tick(5000);
  await flush();
  assert.equal(signal.aborted, true);
  assert.equal(errors, 1);
  context.mock.timers.tick(5000);
  assert.equal(calls.length, 2);
  feed.setVisible(false);
  assert.equal(calls[1].options.signal.aborted, true);
  feed.setVisible(true);
  assert.equal(calls.length, 2);
  await flush();
  assert.equal(calls.length, 3);
  calls[2].resolve({ ok: true, json: async () => ({ ...assignment(1), private: '原文' }) });
  await flush();
  assert.equal(errors, 2);
  assert.deepEqual(received, []);
  context.mock.timers.tick(10000);
  calls[3].resolve({ ok: true, json: async () => assignment(2) });
  await flush();
  assert.deepEqual(received, [[assignment(2), 'online']]);
  feed.setVisible(false);
  context.mock.timers.tick(10000);
  assert.equal(calls.length, 4);
});

test('reads an embedded data URL only once across visibility changes', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const url = `data:application/json,${encodeURIComponent(JSON.stringify(assignment(1)))}`;
  let calls = 0;
  const received = [];
  const feed = createReplayFeed({
    url,
    request: (...args) => { calls += 1; return fetch(...args); },
    onReplay: (...args) => received.push(args),
    onError: () => assert.fail('Embedded replay could not be read'),
  });
  context.after(() => feed.destroy());
  feed.setVisible(true);
  feed.setVisible(false);
  await flush();
  feed.setVisible(true);
  context.mock.timers.tick(20000);
  assert.deepEqual(received, [[assignment(1), 'file']]);
  assert.equal(calls, 1);
});
