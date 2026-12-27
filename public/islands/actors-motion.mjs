const pitch = 34 * Math.PI / 180;
const tau = Math.PI * 2;
const center = [0, -.78, .657];

export const islandSites = {
  market: {
    name: '市集', color: '#ea8150', label: [-7.43, -8.61, 0], shotX: -7.5,
    path: [[-6.49, -3.69, .702], [-6.30, -3.04, .675], [-6.13, -2.34, .665],
      [-5.64, -1.72, .675], [-2.25, .68, .675], [-2.32, -.59, .647], [-1.56, -.94, .647], center],
  },
  tower: {
    name: '觀測站', color: '#3e64ce', label: [0, -2.9, 0], shotX: 0,
    path: [center],
  },
  signal: {
    name: '通訊站', color: '#429e94', label: [7.83, -8.61, 0], shotX: 7.36,
    path: [[5.08, -3.05, .65], [5.12, -2.52, .651], [5.64, -1.72, .675],
      [2.25, .68, .675], [2.32, -.59, .647], [1.56, -.94, .647], center],
  },
};

const mix = (a, b, t) => a + (b - a) * t;
const unit = (n) => Math.min(1, Math.max(0, n));
const smooth = (n) => n * n * (3 - 2 * n);

function joinPath(from, to) {
  const points = [...from.path, ...to.path.slice(0, -1).reverse()];
  let length = 0;
  const legs = points.slice(1).map((end, i) => {
    const start = points[i];
    const size = Math.hypot(end[0] - start[0], end[1] - start[1]);
    length += size;
    return { start, end, size, at: length };
  });
  return { legs, length };
}

const routes = new Map(Object.entries(islandSites).flatMap(([origin, from]) =>
  Object.entries(islandSites).filter(([destination]) => destination !== origin)
    .map(([destination, to]) => [`${origin}:${destination}`, joinPath(from, to)])));

function walkingPose(route, journey) {
  // Ease into walking, maintain a near-constant pace between the bridges and slow before arrival.
  const progress = mix(journey, smooth(journey), .45);
  const distance = route.length * progress;
  const leg = route.legs.find(({ at }) => at >= distance) ?? route.legs.at(-1);
  const step = 1 - (leg.at - distance) / leg.size;
  return {
    point: leg.start.map((value, i) => mix(value, leg.end[i], step)),
    facing: Math.sign(leg.end[0] - leg.start[0]) || 1,
    stride: distance * tau / .65,
    effort: Math.min(1, journey * 14, (1 - journey) * 16),
    walking: true,
    travel: progress,
    action: 'idle',
    progress: 0,
  };
}

export function actorPose(frame) {
  const { site, from, action, phase, reduced } = frame;
  const destination = islandSites[site];
  if (!destination || action === 'idle') return null;
  const route = routes.get(`${from}:${site}`);
  const arrival = route?.length ? (route.length > 12 ? .82 : .66) : 0;
  if (!reduced && phase < arrival) return walkingPose(route, unit(phase / arrival));
  return {
    point: destination.path[0], facing: site === 'signal' ? 1 : -1,
    stride: 0, effort: 0, walking: false, travel: 1, action,
    progress: reduced ? .67 : unit((phase - arrival) / (1 - arrival)),
  };
}

function mobileShot(frame, pose) {
  const target = islandSites[frame.site] ?? islandSites.tower;
  const origin = islandSites[frame.from] ?? target;
  const travel = pose?.travel ?? 1;
  const offset = mix(origin.shotX - origin.path[0][0], target.shotX - target.path[0][0], travel);
  const x = pose ? pose.point[0] + offset : target.shotX;
  const nearTower = 1 - smooth(unit(Math.abs(x) / 7.4));
  const widening = pose?.walking ? Math.sin(travel * Math.PI) : 0;
  return { x, y: mix(-2.85, 1.68, nearTower), z: mix(1.1, 1.45, nearTower), span: 10.5 + 2.1 * widening };
}

function focusAmount({ action, phase, reduced }) {
  if (action === 'start') return reduced ? 0 : smooth(unit((phase - .10) / .40));
  if (action === 'done') return reduced ? 0 : 1 - smooth(unit((phase - .48) / .44));
  return 1;
}

export function cameraView(frame, viewport, pose, time, fallback = false) {
  const { width, height, top, bottom } = viewport;
  const { compact, reduced, action, phase } = frame;
  const portrait = !compact && width < 650 && height > width * 1.22;
  const focus = portrait && pose ? focusAmount(frame) : 0;
  const near = focus > 0 ? mobileShot(frame, pose) : { x: 0, y: 0, z: .53, span: 28.4 };
  const motion = reduced ? 0 : compact ? .35 : 1;
  const framing = compact ? 9.92 : mix(10.7, 6.3, focus);
  const usable = Math.max(height * .42, height - top - bottom);
  const push = action === 'done' ? 0 : Math.sin(phase * Math.PI) * .56;
  const span = Math.max(mix(28.4, near.span, focus) - motion * push, width * framing / usable);
  const yaw = fallback ? 0 : motion * .021 * Math.sin(time * .15);
  const tilt = pitch + (fallback ? 0 : motion * .009 * Math.sin(time * .19));

  return {
    x: near.x * focus + motion * .12 * Math.sin(time * .26),
    y: near.y * focus + motion * .11 * Math.sin(time * .18),
    z: mix(.53, near.z, focus) + (top - bottom) * span / (2 * width * Math.cos(tilt)),
    span,
    yaw,
    pitch: tilt,
  };
}

export function stageClock() {
  let previous;
  let elapsed = 0;
  return ({ time, playing, reduced }) => {
    const delta = previous === undefined ? 0 : time - previous;
    previous = playing && !reduced ? time : undefined;
    if (reduced) return 0;
    if (playing) elapsed += delta >= 0 && delta <= .2 ? delta : 1 / 60;
    return elapsed;
  };
}
