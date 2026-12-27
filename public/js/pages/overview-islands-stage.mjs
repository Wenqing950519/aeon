import { isOwnComputer } from '../address.mjs';
import { islandFrame } from './overview-islands-data.mjs';

export const canReachIslands = () => navigator.onLine || isOwnComputer(location.hostname);

// The overview's snapshot drives the scene. Visibility also governs when the art is first loaded.
export function watchIslandStage(container, signal) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let inView = false;
  let playing = false;
  let cue = null;
  let raf = null;
  let last = null;
  let time = 0;
  let stage = null;
  let loading = false;
  let retryAt = 0;

  const visible = () => inView && !document.hidden && !signal.aborted;

  function paint(tick) {
    raf = null;
    if (!visible()) return;
    const animate = playing && !motion.matches;
    if (animate && last != null) time += Math.min(tick - last, 50) / 1000;
    last = animate ? tick : null;
    stage.paint(islandFrame(cue, { now: Date.now(), time, playing: animate, reduced: motion.matches }));
    if (animate) raf = requestAnimationFrame(paint);
  }

  async function initialize() {
    loading = true;
    try {
      const { createStage } = await (retryAt ? import(`../../islands/stage.mjs?retry=${retryAt}`) : import('../../islands/stage.mjs'));
      if (!visible() || !canReachIslands()) return;
      stage = createStage(container);
      container.dataset.rendered = 'true';
      refresh();
    } catch (error) {
      if (signal.aborted) return;
      // The chart and its text remain useful when the scene cannot load.
      retryAt = Date.now() + 30_000;
      if (canReachIslands()) console.warn('Unable to show the AEON islands.', error);
    } finally {
      loading = false;
    }
  }

  function stop() {
    if (raf != null) cancelAnimationFrame(raf);
    raf = null;
    last = null;
  }

  function refresh() {
    if (!visible()) {
      stop();
      return;
    }
    if (stage && raf == null) raf = requestAnimationFrame(paint);
    if (!stage && !loading && canReachIslands() && Date.now() >= retryAt) void initialize();
  }

  const observer = new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    refresh();
  });
  observer.observe(container);
  motion.addEventListener('change', refresh, { signal });
  signal.addEventListener('abort', () => {
    observer.disconnect();
    stop();
    stage?.destroy();
  }, { once: true });

  return (nextPlaying, nextCue) => {
    playing = nextPlaying;
    cue = nextCue;
    refresh();
  };
}
