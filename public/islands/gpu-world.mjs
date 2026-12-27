const ZERO = [0, 0, 0];
const BOAT_BEARINGS = [13, -61, -62, 17];
const DEFAULT_SUN = [-0.55, -0.52, 0.65];

function readHeader(buffer) {
  if (buffer.byteLength < 4) throw new Error('Incomplete world header');
  const length = new DataView(buffer).getUint32(0, true);
  if (!length || length > buffer.byteLength - 4) throw new Error('Invalid world header length');
  return { header: JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))), start: Math.ceil((4 + length) / 4) * 4 };
}

function validGroups(groups, indexCount) {
  return Array.isArray(groups) && groups.length > 0 && groups.every(({ name, start, count }) => (
    typeof name === 'string' && Number.isInteger(start) && start >= 0 && start % 3 === 0 &&
    Number.isInteger(count) && count >= 0 && count % 3 === 0 && start + count <= indexCount
  ));
}

export function readWorld(buffer) {
  const { header, start } = readHeader(buffer);
  const { stride, vertexCount, indexCount, groups } = header;
  const validCounts = [vertexCount, indexCount].every((value) => Number.isSafeInteger(value) && value > 0);
  const vertexLength = stride * vertexCount;
  const indexStart = start + vertexLength * 4;
  if (stride !== 11 || !validCounts || indexStart + indexCount * 4 !== buffer.byteLength) {
    throw new Error('Invalid world geometry');
  }
  if (!validGroups(groups, indexCount)) throw new Error('Invalid world draw groups');
  const indices = new Uint32Array(buffer, indexStart, indexCount);
  if (indices.some((index) => index >= vertexCount)) throw new Error('Invalid world geometry index');
  const vertices = new Float32Array(buffer, start, vertexLength);
  return { waterZ: 0, sunDirection: DEFAULT_SUN, ...header, indices, vertices };
}

export function boatPose(group, time) {
  const number = Number(group.name.slice(5)) || 1;
  const direction = group.direction;
  const axis = direction ? Math.atan2(direction[1], direction[0]) : (BOAT_BEARINGS[number - 1] ?? 0) * Math.PI / 180;
  const period = 18 + number * 2.3;
  const phase = time * 2 * Math.PI / period + number * 1.75;
  const major = Math.sin(phase) * 0.80;
  const minor = Math.cos(phase) * 0.33;
  const [centerX, centerY] = number === 2 ? [-0.3, -0.23] : [0, 0];
  const offset = [
    centerX + major * Math.cos(axis) - minor * Math.sin(axis),
    centerY + major * Math.sin(axis) + minor * Math.cos(axis),
    0.018 * Math.sin(phase * 5),
  ];
  const angle = axis + Math.atan2(-0.33 * Math.sin(phase), 0.80 * Math.cos(phase));
  const [fx, fy] = group.forward ?? [1, 0];
  return { offset, angle, rotate: angle - Math.atan2(fy, fx), period };
}

export function groupPose(group, time) {
  const { name } = group;
  const pivot = group.pivot ?? ZERO;
  if (name.startsWith('boat-')) return { pivot, ...boatPose(group, time) };
  if (name.startsWith('dish')) {
    const phase = name.endsWith('2') ? 2.9 : 0.4;
    return { pivot, offset: ZERO, rotate: 0.59 * Math.sin(time * 0.48 + phase) };
  }
  const rotate = name === 'dome' ? 0.83 * Math.sin(time * 0.17) : 0;
  return { pivot, offset: ZERO, rotate };
}
