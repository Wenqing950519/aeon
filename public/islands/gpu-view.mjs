function axes(yaw, pitch) {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return {
    right: [cy, sy, 0],
    up: [-sy * sp, cy * sp, cp],
    toward: [sy * cp, -cy * cp, sp],
  };
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function orthographic(target, basis, { width, height, depth }) {
  const rows = [basis.right, basis.up, basis.toward];
  const scales = [2 / width, 2 / height, -2 / depth];
  const matrix = new Float32Array(16);
  rows.forEach((row, index) => {
    for (let axis = 0; axis < 3; axis++) matrix[axis * 4 + index] = row[axis] * scales[index];
    matrix[12 + index] = -dot(row, target) * scales[index];
  });
  matrix[15] = 1;
  return matrix;
}

export function project(point, { width, height, view }) {
  const { right, up, toward } = axes(view.yaw, view.pitch);
  const [px, py, pz] = point;
  const relative = [px - view.x, py - view.y, pz - view.z];
  const scale = width / view.span;
  return { x: width / 2 + dot(relative, right) * scale, y: height / 2 - dot(relative, up) * scale, depth: dot(relative, toward) };
}

export function viewMatrix({ width, height, view }) {
  return orthographic([view.x, view.y, view.z], axes(view.yaw, view.pitch), {
    width: view.span,
    height: view.span * height / width,
    depth: 160,
  });
}

export function eyeDirection(view) {
  return axes(view.yaw, view.pitch).toward;
}

export function lightMatrix(direction, bounds) {
  const toward = normalize(direction);
  const horizontal = Math.hypot(toward[0], toward[1]);
  const basis = axes(horizontal < 0.001 ? 0 : Math.atan2(toward[0], -toward[1]), Math.asin(toward[2]));
  const min = bounds?.min ?? [-14, -13, 0];
  const max = bounds?.max ?? [14, 12, 6];
  const mid = max.map((value, axis) => (value + min[axis]) / 2);
  const half = max.map((value, axis) => (value - min[axis]) / 2);
  const extent = (axis) => dot(half, axis.map(Math.abs)) * 2 + 3;
  return orthographic(mid, basis, { width: extent(basis.right), height: extent(basis.up), depth: 75 });
}

export function normalize(vector) {
  const length = Math.hypot(...vector);
  return vector.map((value) => value / length);
}
