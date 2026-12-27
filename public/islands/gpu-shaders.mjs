const header = '#version 300 es\nprecision highp float;\n';

const objectTransform = `
layout(location = 0) in vec3 aPosition;
uniform vec3 uPivot;
uniform vec3 uOffset;
uniform vec2 uRotation;
vec3 rotateZ(vec3 value) {
  return vec3(mat2(uRotation.x, uRotation.y, -uRotation.y, uRotation.x) * value.xy, value.z);
}
vec3 worldPosition() {
  return uPivot + uOffset + rotateZ(aPosition - uPivot);
}
`;

const shadowSampling = `
uniform highp sampler2DShadow uShadow;
uniform mat4 uLightMatrix;
uniform float uShadowStep;

float compareShadow(vec3 coord, vec2 tap, vec2 slope) {
  return texture(uShadow, coord + vec3(tap, dot(tap, slope)));
}

float shadowAt(vec3 position, float bias, float radius) {
  vec3 coord = (uLightMatrix * vec4(position, 1.0)).xyz * 0.5 + 0.5;
  vec3 dx = dFdx(coord);
  vec3 dy = dFdy(coord);
  float area = dx.x * dy.y - dx.y * dy.x;
  vec2 slope = abs(area) < 1e-10 ? vec2(0.0) : vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / area;
  slope = clamp(slope, -0.8, 0.8);
  if (any(lessThan(coord, vec3(0.0))) || any(greaterThan(coord, vec3(1.0)))) return 1.0;
  coord.z -= bias + 0.71 * uShadowStep * (abs(slope.x) + abs(slope.y));
  float size = radius * uShadowStep;
  float lit = 2.0 * texture(uShadow, coord);
  lit += compareShadow(coord, vec2( 0.82,  0.55) * size, slope);
  lit += compareShadow(coord, vec2(-0.28,  0.94) * size, slope);
  lit += compareShadow(coord, vec2(-0.97, -0.13) * size, slope);
  lit += compareShadow(coord, vec2(-0.28, -0.89) * size, slope);
  lit += compareShadow(coord, vec2( 0.67, -0.63) * size, slope);
  return lit / 7.0;
}
`;

export const shadowShaders = {
  vertex: `${header}
${objectTransform}
uniform mat4 uLightMatrix;
void main() { gl_Position = uLightMatrix * vec4(worldPosition(), 1.0); }
`,
  fragment: `${header}
void main() {}
`,
};

export const modelShaders = {
  vertex: `${header}
${objectTransform}
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in vec2 aSurface;
uniform mat4 uViewMatrix;
out vec3 vWorld;
out vec3 vNormal;
out vec3 vColor;
out vec2 vSurface;
void main() {
  vWorld = worldPosition();
  vNormal = rotateZ(aNormal);
  vColor = aColor;
  vSurface = aSurface;
  gl_Position = uViewMatrix * vec4(vWorld, 1.0);
}
`,
  fragment: `${header}
${shadowSampling}
in vec3 vWorld;
in vec3 vNormal;
in vec3 vColor;
in vec2 vSurface;
uniform vec3 uSun;
uniform vec3 uEye;
out vec4 outColor;

void main() {
  vec3 n = normalize(vNormal);
  vec3 albedo = pow(max(vColor, vec3(0.001)), vec3(2.2));
  float lambert = max(dot(n, uSun), 0.0);
  float shade = shadowAt(vWorld, 0.00026 + (1.0 - lambert) * 0.00042, 4.2);
  float ao = 0.37 + 0.63 * pow(clamp(vSurface.x, 0.0, 1.0), 0.64);
  float sky = n.z * 0.5 + 0.5;
  vec3 indirect = mix(vec3(0.48, 0.55, 0.67), vec3(0.77, 0.82, 0.89), sky) * ao;
  float wrapped = max((dot(n, uSun) + 0.10) / 1.10, 0.0);
  vec3 solar = vec3(1.0, 0.94, 0.86) * wrapped * shade * 0.57;
  vec3 halfVector = normalize(uSun + uEye);
  float roughness = clamp(vSurface.y, 0.0, 1.0);
  float glaze = pow(max(dot(n, halfVector), 0.0), mix(86.0, 12.0, roughness));
  float sheen = glaze * lambert * shade * (0.15 - roughness * 0.10);
  vec3 reflection = normalize(vec3(-0.32, -0.52, 0.79) + uEye * 0.4);
  float softbox = pow(max(dot(n, reflection), 0.0), 5.0) * (0.038 - roughness * 0.026) * ao;
  float rim = pow(1.0 - max(dot(n, uEye), 0.0), 3.0) * (0.51 + n.z * 0.45);
  vec3 clay = albedo * (indirect + solar)
    + vec3(1.0, 0.95, 0.84) * sheen
    + vec3(0.70, 0.81, 1.0) * (softbox + 0.014 * rim * ao);
  clay /= 1.0 + 0.47 * max(clay - 0.68, 0.0);
  outColor = vec4(pow(clay, vec3(1.0 / 2.2)), 1.0);
}
`,
};

export const waterShaders = {
  vertex: `${header}
uniform mat4 uViewMatrix;
uniform float uWaterZ;
out vec3 vWorld;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vWorld = vec3(corner * 72.0, uWaterZ);
  gl_Position = uViewMatrix * vec4(vWorld, 1.0);
}
`,
  fragment: `${header}
${shadowSampling}
in vec3 vWorld;
uniform float uTime;
uniform sampler2D uShore;
uniform vec3 uShoreBounds;
uniform vec4 uBoats[4];
out vec4 outColor;

vec2 hash2(vec2 p) {
  vec3 h = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
  h += dot(h, h.yzx + 33.33);
  return fract((h.xx + h.yz) * h.zy);
}

float speckles(vec2 p, float time) {
  vec2 grid = vec2(2.25, 3.8);
  vec2 cell = floor(p * grid);
  vec2 random = hash2(cell);
  vec2 position = mix(vec2(0.23), vec2(0.77), random);
  vec2 fromCenter = abs(fract(p * grid) - position);
  float fade = smoothstep(0.52, 0.96, sin(time * (0.9 + 0.8 * random.x) + random.y * 38.0));
  float line = (1.0 - smoothstep(0.02, 0.15, fromCenter.x)) * (1.0 - smoothstep(0.015, 0.063, fromCenter.y));
  return line * fade * step(0.48, random.x);
}

float wakes(vec2 p, float time) {
  float foam = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 boat = uBoats[i];
    vec2 fromBoat = p - boat.xy;
    float aft = -dot(fromBoat, boat.zw) - 0.26;
    if (aft < 0.0 || aft > 1.85) continue;
    float offAxis = abs(dot(fromBoat, vec2(-boat.w, boat.z)));
    float edge = 0.073 + aft * 0.25;
    float ribbon = 1.0 - smoothstep(0.011, 0.058 + aft * 0.024, abs(offAxis - edge));
    float wakelet = 0.63 + 0.37 * cos(aft * 21.0 - time * 4.2);
    float trail = (1.0 - smoothstep(0.025, 0.118 + aft * 0.05, offAxis)) * exp(-aft * 3.1);
    float fade = smoothstep(0.0, 0.10, aft) * (1.0 - smoothstep(0.37, 1.85, aft));
    foam = max(foam, (ribbon * wakelet + 0.43 * trail) * fade);
  }
  return foam;
}

float coastDistance(vec2 p) {
  vec2 uv = (p - uShoreBounds.xy) / uShoreBounds.z;
  return 3.25 * texture(uShore, clamp(uv, 0.001, 0.999)).r;
}

vec3 seaColor(vec2 p, float coast, float time) {
  float latitude = smoothstep(-12.5, 13.0, p.y + 0.43 * p.x);
  vec3 clear = mix(vec3(0.56, 0.83, 0.81), vec3(0.64, 0.83, 0.94), latitude);
  float broadLight = sin(p.x * 0.25 + p.y * 0.35 + time * 0.11) * sin(p.y * 0.36 - p.x * 0.12 - time * 0.08);
  clear += 0.025 * broadLight + 0.012 * cos(p.x * 0.50 + p.y * 0.33 + time * 0.13);
  vec3 shallow = mix(vec3(0.55, 0.85, 0.83), vec3(0.78, 0.925, 0.87), exp(-coast * 2.35));
  vec3 water = mix(shallow, clear, smoothstep(0.18, 2.45, coast));

  float wind = sin(p.y * 13.2 + p.x * 0.88 + 0.95 * sin(p.x * 5.7 - time * 0.47) - time * 1.32);
  float swell = sin(p.y * 8.1 - p.x * 3.6 + 0.87 * cos(p.x * 1.8 + p.y * 0.8) - time * 1.03);
  float fan = sin(p.y * 3.6 + p.x * 7.1 + 0.55 * cos(p.x * 4.0 + p.y * 3.1) + time * 0.48);
  float shimmer = (0.45 * wind + 0.30 * swell + 0.25 * fan) * (0.43 + 0.57 * broadLight);
  float glass = 1.0 - smoothstep(0.019, 0.245, abs(wind + swell * 0.7 + fan * 0.32));
  water += 0.018 * shimmer + 0.047 * glass * smoothstep(0.03, 0.25, coast) * (1.0 - smoothstep(0.44, 1.8, coast));

  float slowRun = 0.50 + 0.5 * sin(p.x * 2.5 + p.y * 3.3 - time * 0.49);
  float breaker = 0.5 + 0.5 * cos(coast * 22.5 - time * 2.16 + slowRun * 0.48);
  float foam = smoothstep(0.89, 0.995, breaker) * exp(-coast * 2.55) * smoothstep(0.09, 0.24, coast);
  foam *= 0.34 + 0.66 * slowRun;
  return water + vec3(0.113, 0.103, 0.089) * foam;
}

void main() {
  vec2 p = vWorld.xy;
  float coast = coastDistance(p);
  vec3 water = seaColor(p, coast, uTime);
  float shade = shadowAt(vWorld, 0.00019, 5.8);
  water = mix(water * vec3(0.77, 0.85, 0.91), water, shade);
  float sparkle = speckles(p, uTime) * shade;
  float foam = wakes(p, uTime) * (0.55 + 0.45 * shade);
  water += vec3(0.18, 0.145, 0.106) * sparkle + vec3(0.25, 0.23, 0.18) * foam;
  outColor = vec4(water, 1.0);
}
`,
};
