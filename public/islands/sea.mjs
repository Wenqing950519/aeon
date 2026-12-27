import { asset } from './assets.mjs';
import { device, lightTarget, modelMesh } from './gpu-device.mjs';
import { modelShaders, shadowShaders, waterShaders } from './gpu-shaders.mjs';
import { shoreTexture } from './gpu-shore.mjs';
import { eyeDirection, lightMatrix, normalize, viewMatrix } from './gpu-view.mjs';
import { groupPose, readWorld } from './gpu-world.mjs';

async function loadWorld(signal) {
  const response = await fetch(asset('world.bin'), { signal });
  if (!response.ok) throw new Error(`Could not load the island model (${response.status})`);
  const bytes = await response.arrayBuffer();
  const signature = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 2));
  if (signature[0] !== 31 || signature[1] !== 139) return readWorld(bytes);
  const inflated = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return readWorld(await new Response(inflated).arrayBuffer());
}

function resize(canvas, { width, height, pixelRatio }) {
  const ratio = Math.min(pixelRatio || 1, 1.8, Math.sqrt(2050000 / (width * height)));
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  if (w !== canvas.width) canvas.width = w;
  if (h !== canvas.height) canvas.height = h;
}

function sceneAssets(gpu, world) {
  const sun = normalize(world.sunDirection);
  return {
    world,
    sun,
    lightMatrix: lightMatrix(sun, world.bounds),
    mesh: modelMesh(gpu, world),
    shore: shoreTexture(gpu, world),
    shadow: lightTarget(gpu),
    passes: {
      shadow: gpu.program(shadowShaders),
      model: gpu.program(modelShaders),
      water: gpu.program(waterShaders),
    },
  };
}

function drawGroups(gl, { uniforms }, groups, poses) {
  for (let i = 0; i < groups.length; i++) {
    const { start, count } = groups[i];
    const { offset, pivot, rotate } = poses[i];
    gl.uniform3fv(uniforms.uPivot, pivot);
    gl.uniform3fv(uniforms.uOffset, offset);
    gl.uniform2f(uniforms.uRotation, Math.cos(rotate), Math.sin(rotate));
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, start * 4);
  }
}

function drawShadow(gl, scene, poses) {
  const { shadow, mesh, passes, world } = scene;
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.buffer);
  gl.viewport(0, 0, shadow.size, shadow.size);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.POLYGON_OFFSET_FILL);
  gl.polygonOffset(1, 1);
  gl.useProgram(passes.shadow.item);
  gl.uniformMatrix4fv(passes.shadow.uniforms.uLightMatrix, false, scene.lightMatrix);
  gl.bindVertexArray(mesh);
  drawGroups(gl, passes.shadow, world.groups, poses);
  gl.disable(gl.POLYGON_OFFSET_FILL);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}

function setLighting(gl, scene, pass, matrix) {
  const { uniforms } = pass;
  gl.useProgram(pass.item);
  gl.uniformMatrix4fv(uniforms.uViewMatrix, false, matrix);
  gl.uniformMatrix4fv(uniforms.uLightMatrix, false, scene.lightMatrix);
  gl.uniform1f(uniforms.uShadowStep, 1 / scene.shadow.size);
  gl.uniform1i(uniforms.uShadow, 0);
}

function updateWakes(wakes, poses) {
  wakes.fill(300);
  let index = 0;
  for (const { pivot, offset, angle } of poses) {
    if (angle === undefined || index >= wakes.length) continue;
    wakes[index++] = pivot[0] + offset[0];
    wakes[index++] = pivot[1] + offset[1];
    wakes[index++] = Math.cos(angle);
    wakes[index++] = Math.sin(angle);
  }
}

function drawWater(gl, scene, frame, wakes) {
  const { passes, shore, world } = scene;
  const { uniforms } = passes.water;
  setLighting(gl, scene, passes.water, frame.matrix);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, shore.texture);
  gl.uniform1i(uniforms.uShore, 1);
  gl.uniform3fv(uniforms.uShoreBounds, shore.bounds);
  gl.uniform1f(uniforms.uWaterZ, world.waterZ);
  gl.uniform1f(uniforms.uTime, frame.time);
  gl.uniform4fv(uniforms.uBoats, wakes);
  gl.bindVertexArray(null);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function drawScene(gl, scene, frame, wakes) {
  const { passes, mesh, world, shadow, sun } = scene;
  const { uniforms } = passes.model;
  gl.clearColor(0.55, 0.81, 0.88, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, shadow.texture);
  setLighting(gl, scene, passes.model, frame.matrix);
  gl.uniform3fv(uniforms.uSun, sun);
  gl.uniform3fv(uniforms.uEye, frame.eye);
  gl.bindVertexArray(mesh);
  drawGroups(gl, passes.model, world.groups, frame.poses);
  drawWater(gl, scene, frame, wakes);
}

function renderer(canvas, gpu, world, options) {
  const { gl } = gpu;
  const scene = sceneAssets(gpu, world);
  const wakes = new Float32Array(16);
  let lastShadowFrame = -1;
  let destroyed = false;
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  return {
    draw(frame) {
      if (destroyed || gl.isContextLost() || !(frame.width > 0 && frame.height > 0)) return false;
      resize(canvas, frame);
      const animate = options.motion !== false && frame.motion !== false;
      const time = animate ? frame.time || 0 : 0;
      const poses = world.groups.map((group) => groupPose(group, time));
      const shadowFrame = Math.floor(time * 24);
      if (shadowFrame !== lastShadowFrame) {
        drawShadow(gl, scene, poses);
        lastShadowFrame = shadowFrame;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      updateWakes(wakes, poses);
      drawScene(gl, scene, { time, poses, matrix: viewMatrix(frame), eye: eyeDirection(frame.view) }, wakes);
      return !gl.isContextLost();
    },
    destroy() {
      destroyed = true;
      gpu.destroy();
    },
  };
}

export async function createSea(canvas, options = {}) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true });
  if (!gl) return null;
  const gpu = device(gl);
  try {
    const world = await loadWorld(options.signal);
    if (gl.isContextLost()) return null;
    return renderer(canvas, gpu, world, options);
  } catch (error) {
    gpu.destroy();
    throw error;
  }
}
