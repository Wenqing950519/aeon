import assert from 'node:assert/strict';
import test from 'node:test';
import { boatPose, readWorld } from '../public/islands/gpu-world.mjs';
import { viewMatrix, project } from '../public/islands/gpu-view.mjs';

const camera = { width: 1120, height: 630, view: { x: 0, y: 0, z: 1, span: 28, yaw: 0, pitch: Math.PI / 6 } };

test('the world camera uses one horizontal scale and the same projection for the canvas and HTML', () => {
  assert.deepEqual(project([0, 0, 1], camera), { x: 560, y: 315, depth: 0 });
  const point = [5, 3, 2];
  const pixel = project(point, camera);
  const matrix = viewMatrix(camera);
  const clip = (row) => point.reduce((sum, value, axis) => sum + value * matrix[axis * 4 + row], matrix[12 + row]);
  assert.equal(pixel.x, 760);
  assert.ok(Math.abs(pixel.x - (1 + clip(0)) * camera.width / 2) < 0.001);
  assert.ok(Math.abs(pixel.y - (1 - clip(1)) * camera.height / 2) < 0.001);
  assert.ok(project([0, -2, 1], camera).depth > 0);
});

function worldBuffer(group = { name: 'static', start: 0, count: 3 }) {
  const header = new TextEncoder().encode(JSON.stringify({ vertexCount: 3, indexCount: 3, stride: 11, groups: [group] }));
  const start = Math.ceil((4 + header.length) / 4) * 4;
  const buffer = new ArrayBuffer(start + 33 * 4 + 3 * 4);
  new DataView(buffer).setUint32(0, header.length, true);
  new Uint8Array(buffer, 4, header.length).set(header);
  new Uint32Array(buffer, start + 33 * 4).set([0, 1, 2]);
  return buffer;
}

test('world assets reject malformed geometry and draw groups before upload', () => {
  const buffer = worldBuffer();
  const world = readWorld(buffer);
  assert.deepEqual([...world.indices], [0, 1, 2]);
  assert.equal(world.vertices.length, 33);
  assert.throws(() => readWorld(buffer.slice(0, -4)), /geometry/i);
  assert.throws(() => readWorld(worldBuffer({ name: 'static', start: 1, count: 3 })), /group/i);
});

test('the boat returns smoothly after a lap and its wake points behind its current heading', () => {
  const boat = { name: 'boat-1', pivot: [1, -2, 0.03], direction: [1, 0] };
  const start = boatPose(boat, 0);
  const next = boatPose(boat, 0.015);
  const [vx, vy] = next.offset.map((value, axis) => value - start.offset[axis]);
  assert.ok(vx * Math.cos(start.angle) + vy * Math.sin(start.angle) > 0);
  const last = boatPose(boat, start.period);
  assert.ok(Math.hypot(...last.offset.slice(0, 2).map((value, axis) => value - start.offset[axis])) < 1e-8);
});
