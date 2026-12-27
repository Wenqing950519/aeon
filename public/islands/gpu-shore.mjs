const SIZE = 512;
const RANGE = 3.25;

function rasterize(shoreline, bounds) {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return new Uint8Array(SIZE * SIZE).fill(255);
  const [x, y, span] = bounds;
  const scale = SIZE / span;
  for (const polygon of shoreline) {
    ctx.beginPath();
    polygon.forEach(([px, py], index) => {
      const method = index ? 'lineTo' : 'moveTo';
      ctx[method]((px - x) * scale, (py - y) * scale);
    });
    ctx.closePath();
    ctx.fill();
  }
  const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data;
  return distanceField(rgba, span);
}

function propagate(field, start, end, step, forward) {
  const side = forward ? -1 : 1;
  const row = side * SIZE;
  for (let y = start; y !== end; y += step) {
    for (let x = start; x !== end; x += step) {
      const index = y * SIZE + x;
      const left = x + side >= 0 && x + side < SIZE;
      const right = x - side >= 0 && x - side < SIZE;
      const above = y + side >= 0 && y + side < SIZE;
      field[index] = Math.min(
        field[index],
        left ? field[index + side] + 1 : Infinity,
        above ? field[index + row] + 1 : Infinity,
        above && left ? field[index + row + side] + Math.SQRT2 : Infinity,
        above && right ? field[index + row - side] + Math.SQRT2 : Infinity,
      );
    }
  }
}

function distanceField(rgba, span) {
  const field = new Float32Array(SIZE * SIZE);
  const cap = RANGE * SIZE / span;
  for (let i = 0; i < field.length; i++) field[i] = cap * (1 - rgba[i * 4 + 3] / 255);
  propagate(field, 0, SIZE, 1, true);
  propagate(field, SIZE - 1, -1, -1, false);
  return Uint8Array.from(field, (value) => Math.round(value / cap * 255));
}

export function shoreTexture(gpu, world) {
  const { gl } = gpu;
  const min = world.bounds?.min ?? [-14, -14];
  const max = world.bounds?.max ?? [14, 14];
  const span = Math.max(max[0] - min[0], max[1] - min[1]) + 2 * (RANGE + 0.5);
  const bounds = [(max[0] + min[0] - span) / 2, (max[1] + min[1] - span) / 2, span];
  const data = rasterize(world.shoreline ?? [], bounds);
  const texture = gpu.track('Texture', gl.createTexture());
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, SIZE, SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return { bounds, texture };
}
