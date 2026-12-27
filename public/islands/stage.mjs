import { asset } from './assets.mjs';
import { actorPose, cameraView, stageClock } from './actors-motion.mjs';
import { drawActors } from './actors-art.mjs';
import { drawWater } from './actors-water.mjs';

const emptyFrame = {
  site: 'idle', from: 'idle', action: 'idle', phase: 0, time: 0,
  playing: false, reduced: true, compact: false,
};

function ensureStyles(document) {
  if (document.getElementById('island-stage-css')) return;
  const stylesheet = document.createElement('link');
  stylesheet.id = 'island-stage-css';
  stylesheet.rel = 'stylesheet';
  stylesheet.href = './islands/stage.css';
  document.head.append(stylesheet);
}

function stageLayers(container) {
  const document = container.ownerDocument;
  const scene = document.createElement('div');
  const fallback = document.createElement('canvas');
  const graph = document.createElement('canvas');
  const actors = document.createElement('canvas');
  scene.className = 'aeon-island-stage-scene';
  scene.setAttribute('aria-hidden', 'true');
  graph.hidden = true;
  scene.append(fallback, graph, actors);
  container.classList.add('aeon-island-stage');
  container.append(scene);
  return { scene, fallback, graph, actors };
}

function measure(container, compact) {
  const width = container.clientWidth;
  const height = container.clientHeight;
  const browser = container.ownerDocument.defaultView;
  const style = compact ? null : browser.getComputedStyle(container);
  const top = compact ? Math.min(14, height * .075) : parseFloat(style.getPropertyValue('--stage-top')) || 0;
  const bottom = compact ? Math.min(14, height * .062) : parseFloat(style.getPropertyValue('--stage-bottom')) || 0;
  const pixelRatio = Math.min(browser.devicePixelRatio || 1, 2, Math.sqrt(3_000_000 / (width * height)));
  return { width, height, top, bottom, pixelRatio };
}

function sizeContext(context, { width, height, pixelRatio }) {
  const { canvas } = context;
  const rasterWidth = Math.round(width * pixelRatio);
  const rasterHeight = Math.round(height * pixelRatio);
  if (canvas.width !== rasterWidth) canvas.width = rasterWidth;
  if (canvas.height !== rasterHeight) canvas.height = rasterHeight;
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
}

export function createStage(container) {
  const document = container.ownerDocument;
  const browser = document.defaultView;
  const life = new AbortController();
  const clock = stageClock();
  const preview = document.createElement('img');
  let input = emptyFrame;
  let time = 0;
  let gpu = null;
  let generation = 0;

  ensureStyles(document);
  const { scene, fallback, graph, actors } = stageLayers(container);
  const waterContext = fallback.getContext('2d', { alpha: false });
  const actorContext = actors.getContext('2d');

  function drawGpu(frame) {
    if (!gpu) return false;
    try {
      return gpu.draw(frame) !== false;
    } catch {
      gpu.destroy();
      gpu = null;
      return false;
    }
  }

  function redraw() {
    if (life.signal.aborted) return;
    const viewport = measure(container, input.compact);
    if (!viewport.width || !viewport.height) return;
    const pose = actorPose(input);
    const hasRenderer = Boolean(gpu);
    const frame = { ...viewport, time, view: cameraView(input, viewport, pose, time, !hasRenderer) };
    const hasGpu = drawGpu(frame);
    if (!hasGpu && waterContext) {
      if (hasRenderer) frame.view = cameraView(input, viewport, pose, time, true);
      sizeContext(waterContext, frame);
      drawWater(waterContext, frame, preview, input.reduced);
    }
    if (actorContext) {
      sizeContext(actorContext, frame);
      drawActors(actorContext, frame, pose, input, viewport);
    }
    if (graph.hidden === hasGpu) {
      graph.hidden = !hasGpu;
      fallback.hidden = hasGpu;
    }
  }

  async function initializeGpu() {
    const job = ++generation;
    try {
      const { createSea } = await import('./sea.mjs');
      if (life.signal.aborted || job !== generation) return;
      const ready = await createSea(graph, { signal: life.signal });
      if (life.signal.aborted || job !== generation) {
        ready?.destroy();
        return;
      }
      gpu = ready;
    } catch {
      // Canvas remains ready while WebGL is unavailable.
      if (job !== generation) return;
      gpu = null;
    }
    redraw();
  }

  const listener = { signal: life.signal };
  graph.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    generation++;
    gpu?.destroy();
    gpu = null;
    redraw();
  }, listener);
  graph.addEventListener('webglcontextrestored', initializeGpu, listener);
  preview.addEventListener('load', redraw, { ...listener, once: true });
  preview.src = asset('islands.webp');
  const observer = new browser.ResizeObserver(redraw);
  observer.observe(container);
  redraw();
  void initializeGpu();

  return {
    paint(frame) {
      if (life.signal.aborted) return;
      input = frame;
      time = clock(frame);
      redraw();
    },
    destroy() {
      if (life.signal.aborted) return;
      life.abort();
      observer.disconnect();
      gpu?.destroy();
      scene.remove();
      container.classList.remove('aeon-island-stage');
    },
  };
}
