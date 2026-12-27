export function device(gl) {
  const remove = [];
  function track(kind, value) {
    if (!value) throw new Error(`Could not allocate WebGL ${kind}`);
    remove.push(() => gl[`delete${kind}`](value));
    return value;
  }
  function shader(type, source) {
    const item = track('Shader', gl.createShader(type));
    gl.shaderSource(item, source);
    gl.compileShader(item);
    if (!gl.getShaderParameter(item, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(item));
    return item;
  }
  function program({ vertex, fragment }) {
    const item = track('Program', gl.createProgram());
    gl.attachShader(item, shader(gl.VERTEX_SHADER, vertex));
    gl.attachShader(item, shader(gl.FRAGMENT_SHADER, fragment));
    gl.linkProgram(item);
    if (!gl.getProgramParameter(item, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(item));
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(item, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(item, i);
      uniforms[name.replace(/\[0\]$/, '')] = gl.getUniformLocation(item, name);
    }
    return { item, uniforms };
  }
  function buffer(target, data) {
    const item = track('Buffer', gl.createBuffer());
    gl.bindBuffer(target, item);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    return item;
  }
  function destroy() {
    while (remove.length) remove.pop()();
  }
  return { gl, track, program, buffer, destroy };
}

export function modelMesh(gpu, world) {
  const { gl } = gpu;
  const vao = gpu.track('VertexArray', gl.createVertexArray());
  gl.bindVertexArray(vao);
  gpu.buffer(gl.ARRAY_BUFFER, world.vertices);
  gpu.buffer(gl.ELEMENT_ARRAY_BUFFER, world.indices);
  const starts = [0, 3, 6, 9];
  const sizes = [3, 3, 3, 2];
  starts.forEach((start, location) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, sizes[location], gl.FLOAT, false, world.stride * 4, start * 4);
  });
  gl.bindVertexArray(null);
  return vao;
}

export function lightTarget(gpu) {
  const { gl } = gpu;
  const size = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const texture = gpu.track('Texture', gl.createTexture());
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const buffer = gpu.track('Framebuffer', gl.createFramebuffer());
  gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Could not create island shadow map');
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { texture, buffer, size };
}
