import { project } from './gpu-view.mjs';

const marks = Array.from({ length: 161 }, (_, i) => [
  ((i * 127 + i * i * 17) % 503) / 503,
  ((i * 83 + i * i * 31) % 509) / 509,
  1.2 + ((i * 179 + 41) % 101) / 19,
  i * 1.618,
]);

function fillWater(ctx, frame) {
  const water = ctx.createLinearGradient(0, 0, frame.width * .35, frame.height);
  water.addColorStop(0, '#a9d8e7');
  water.addColorStop(.52, '#8cc8dd');
  water.addColorStop(1, '#79bed7');
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, frame.width, frame.height);
}

function ripples(ctx, { width, height, time }, reduced) {
  const size = Math.min(width, height);
  const count = Math.min(marks.length, Math.ceil(width * height / 3800));
  ctx.save();
  ctx.lineCap = 'round';
  for (const [baseX, baseY, length, phase] of marks.slice(0, count)) {
    const x = baseX * width + Math.sin(time * .5 + phase) * size * .008;
    const y = baseY * height + Math.sin(time * .26 + phase) * size * .004;
    const bright = reduced ? .47 : .5 + Math.sin(time * 1.55 + phase) * .5;
    ctx.globalAlpha = .07 + bright * .25;
    ctx.strokeStyle = '#f5ffff';
    ctx.lineWidth = .55 + baseY * .75;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + length * .6, y - .66, x + length * (1 + baseY * 1.15), y - .47);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawWater(ctx, frame, image, reduced) {
  fillWater(ctx, frame);
  ripples(ctx, frame, reduced);
  if (!image.naturalWidth) return;
  const center = project([0, 0, 1], frame);
  const width = 28 * frame.width / frame.view.span;
  const height = width * image.naturalHeight / image.naturalWidth;
  ctx.drawImage(image, center.x - width / 2, center.y - height / 2, width, height);
}
