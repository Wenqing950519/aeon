import { asset } from './assets.mjs';
import { createReplayFeed } from './replay-feed.mjs';
import { createReplayPlayer } from './replay-player.mjs';
import { createStage } from './stage.mjs';
import { createView } from './view.mjs';

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const view = createView({
  toggle: () => player.toggle(),
  seek: (seconds) => player.seek(seconds),
  setSpeed: (speed) => player.setSpeed(speed),
});
const stage = createStage(view.container);
const player = createReplayPlayer({
  reduced: motion.matches, render: (state) => view.render(state), paint: (frame) => stage.paint(frame),
});
const feed = createReplayFeed({
  url: asset('latest.json'),
  onReplay: (replay, source) => player.setReplay(replay, source),
  onError: () => player.reportError(),
});

function updateVisibility() {
  const visible = !document.hidden;
  player.setVisible(visible);
  feed.setVisible(visible);
}

function updateMotion() {
  player.setReduced(motion.matches);
}

document.addEventListener('visibilitychange', updateVisibility);
motion.addEventListener('change', updateMotion);
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  document.removeEventListener('visibilitychange', updateVisibility);
  motion.removeEventListener('change', updateMotion);
  feed.destroy();
  player.destroy();
  stage.destroy();
  view.destroy();
});
updateVisibility();
