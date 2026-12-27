import { islandSites } from './actors-motion.mjs';
import { demoCue } from './actors-cues.mjs';
import { project } from './gpu-view.mjs';

const navy = '#143456';
const deep = '#102444';
const paper = '#fffae8';
const paths = new Map();

function gradient(ctx, stops, [x, y, toX, toY]) {
  const paint = ctx.createLinearGradient(x, y, toX, toY);
  stops.forEach(([offset, color]) => paint.addColorStop(offset, color));
  return paint;
}

function ellipse(ctx, [x, y, rx, ry], fill, rotation = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function shape(ctx, data, fill) {
  if (!paths.has(data)) paths.set(data, new Path2D(data));
  ctx.fillStyle = fill;
  ctx.fill(paths.get(data));
}

function line(ctx, points, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function round(ctx, box, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(...box, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function foot(ctx, x, step, rear) {
  const lift = Math.max(0, step) * 5;
  const endX = x + step * 4.8;
  const heel = -3 - lift;
  line(ctx, [[x, -15], [endX - 1, heel - 2]], rear ? '#275070' : '#28708c', 5.9);
  ellipse(ctx, [endX + 1, heel + 1.5, 5.1, 1.9], '#915d4b', -.04);
  ellipse(ctx, [endX + .75, heel, 5.1, 2.6], rear ? '#f0dab2' : '#fff5d9', -.13);
  line(ctx, [[endX + .1, heel - 1.6], [endX + 2.3, heel - 1.65]], '#baaf9e', .65);
}

function pack(ctx) {
  const cloth = gradient(ctx, [[0, '#ffbe73'], [.6, '#dc7843'], [1, '#9b443d']], [-15, -27, -3, -12]);
  shape(ctx, 'M -6 -28 Q -15 -30 -16 -22 L -16 -15 Q -15 -10 -8 -10 L -5 -13 Z', cloth);
  shape(ctx, 'M -15 -20 Q -12 -23 -7 -22 L -7 -17 Q -10 -16 -15 -17 Z', '#ffc97d');
  round(ctx, [-12.8, -20, 1.6, 3.8], .6, '#ffedbf');
  shape(ctx, 'M -13 -26 Q -14 -31 -9 -31 L -6 -29 L -6 -27 Q -9 -30 -11 -26 Z', '#ac5842');
}

function jacket(ctx) {
  const coat = gradient(ctx, [[0, '#78d0ce'], [.5, '#3a9d9f'], [1, '#2a677f']], [-8, -28, 10, -12]);
  shape(ctx, 'M -8 -26 Q -4 -31 4 -29 Q 8 -28 10 -20 L 10 -14 Q 6 -10 -6 -11 Q -11 -13 -10 -18 Z', coat);
  shape(ctx, 'M -7 -28 L 5 -29 L 7 -23 Q 0 -22 -3 -25 Z', '#e4f1d7');
  line(ctx, [[4, -25], [5, -14]], '#237185', 1.25);
  line(ctx, [[6.5, -18], [8.3, -18.5]], '#92d1c5', 1.05);
  line(ctx, [[-7, -25], [-5, -19], [-5, -15]], '#ffe0a6', 2.25);
  round(ctx, [-6.4, -19.1, 2.5, 2.2], .65, '#e88d50');
}

function head(ctx, time) {
  const skin = gradient(ctx, [[0, '#ffe8bf'], [.46, '#ffcf99'], [1, '#dd9176']], [-8, -45, 11, -31]);
  ellipse(ctx, [0, -39, 12.7, 12.1], '#283b55', -.12);
  ellipse(ctx, [-9.8, -37, 3.3, 3.9], '#efa889', .04);
  ellipse(ctx, [1.6, -39, 11.3, 11.1], skin, -.14);
  shape(ctx, 'M -10 -39 Q -13 -44 -6 -49 Q 5 -54 10 -45 Q 9 -43 4 -43 Q -1 -41 -7 -44 L -7 -39 Z', '#29405d');
  const eyeHeight = Math.sin(time * 3.1) > .995 ? .45 : 1.43;
  ellipse(ctx, [3.6, -39.2, 1.26, eyeHeight], deep, -.08);
  ellipse(ctx, [9.1, -39.6, .92, eyeHeight * .84], deep);
  ellipse(ctx, [2.1, -35.8, 1.9, .88], '#e98e7d', -.05);
  ellipse(ctx, [10.3, -36.8, 1.05, .62], '#ef9c83', -.03);
  line(ctx, [[6.25, -34.8], [7.1, -34.25], [8, -34.9]], '#9f554f', .75);
}

function cap(ctx) {
  const top = gradient(ctx, [[0, '#75a6ed'], [.52, '#4369c2'], [1, '#2b417f']], [-9, -56, 11, -43]);
  shape(ctx, 'M -12 -44 C -12 -51 -8 -55 -2 -55 C 4 -57 11 -51 11 -45 Q 2 -41 -12 -44 Z', top);
  shape(ctx, 'M -5 -53 Q -2 -55 2 -54 L 6 -52 L 7 -46 L 1 -45 Z', '#5281d9');
  shape(ctx, 'M 0 -45 Q 9 -48 13 -47 L 18 -45 Q 19 -42 13 -42 Q 7 -42 0 -44 Z', '#253f80');
  shape(ctx, 'M 1 -45 Q 10 -48 16 -46 L 18 -45 Q 11 -43 1 -44 Z', '#73a4eb');
  round(ctx, [3, -51, 4.5, 3.5], .95, '#ffd78c');
  ellipse(ctx, [-2.5, -55, 1.4, .76], '#a2bcf8');
}

const props = {
  start: { kind: 'paper', color: '#537cd2', lift: 5 },
  catalog: { kind: 'book', color: '#e4874e', lift: 7 },
  quote: { kind: 'paper', color: '#357998', lift: 6 },
  commit: { kind: 'box', color: '#d28543', lift: 9 },
  orders: { kind: 'book', color: '#498d88', lift: 6 },
  finish: { kind: 'check', color: '#399481', lift: 10 },
  done: { kind: 'check', color: '#3d6db7', lift: 14 },
  buy: { kind: 'box', color: '#d28543', lift: 8 },
  message: { kind: 'envelope', color: '#3f75b3', lift: 9 },
  board: { kind: 'paper', color: '#3b8280', lift: 12 },
  object: { kind: 'box', color: '#ba7748', lift: 6 },
  handoff: { kind: 'box', color: '#ba7748', lift: 11 },
  schedule: { kind: 'book', color: '#577bb5', lift: 7 },
  intent: { kind: 'paper', color: '#4d829c', lift: 5 },
  ruling: { kind: 'book', color: '#6e69a4', lift: 8 },
  report: { kind: 'envelope', color: '#488985', lift: 8 },
  refused: { kind: 'cross', color: '#b95859', lift: 4 },
};

function iconMark(ctx, kind, color) {
  if (kind === 'coin') {
    ellipse(ctx, [.8, .8, 6.1, 6], '#cd8c42');
    ellipse(ctx, [0, -.5, 6.1, 6], '#ffc86b');
    ellipse(ctx, [0, -.5, 4.2, 4.2], '#ffe1a0');
    round(ctx, [-1.2, -3.45, 2.3, 5.9], 1, '#d28b43');
  } else if (kind === 'check' || kind === 'cross') {
    ellipse(ctx, [0, 0, 6.5, 6.5], kind === 'check' ? '#cdf2d9' : '#f8ddd4');
    if (kind === 'check') line(ctx, [[-3.2, .15], [-.8, 2.5], [3.5, -2.7]], color, 1.65);
    else {
      line(ctx, [[-2.25, -2.25], [2.25, 2.25]], color, 1.65);
      line(ctx, [[-2.25, 2.25], [2.25, -2.25]], color, 1.65);
    }
  } else {
    round(ctx, [-7, -4.8, 14, 9.6], 1.85, '#c5def9');
    if (kind === 'envelope') line(ctx, [[-5.7, -3.55], [0, .22], [5.7, -3.55]], color, 1.1);
    else {
      ellipse(ctx, [-7.14, 0, 1.32, 1.55], '#fffcf1');
      ellipse(ctx, [7.14, 0, 1.32, 1.55], '#fffcf1');
      line(ctx, [[-3.1, -1.35], [2.7, -1.35]], color, 1.15);
      line(ctx, [[-3.1, 1.34], [.75, 1.34]], color, 1.15);
    }
  }
}

function prop(ctx, style, x, y) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-.18);
  if (style.kind === 'box') {
    shape(ctx, 'M -2 -5 L 4 -7 L 11 -4 L 11 4 L 3 7 L -2 4 Z', '#d68b54');
    shape(ctx, 'M -2 -5 L 4 -7 L 11 -4 L 4 -1 Z', '#ffdc98');
    shape(ctx, 'M 4 -1 L 11 -4 L 11 4 L 4 7 Z', '#ae6846');
    line(ctx, [[.9, -6], [7.6, -2.6], [7.6, 4.7]], '#f9cf7d', 1.5);
  } else if (['check', 'cross', 'envelope'].includes(style.kind)) {
    ctx.translate(4, 0);
    iconMark(ctx, style.kind, style.color);
  } else {
    round(ctx, [-2.3, -6.7, 11, 13.5], 1.7, style.color);
    round(ctx, [-1.1, -5.4, 8.7, 10.5], 1.15, paper);
    for (const [offset, end] of [[-2.3, 5.2], [0, 5.5], [2.3, 3.8]]) {
      line(ctx, [[.7, offset], [end, offset]], style.color, .8);
    }
  }
  ctx.restore();
}

function gesture(ctx, pose, bounce) {
  const style = props[pose.action];
  const show = style ? Math.min(1, pose.progress * 4.8) : 0;
  const lift = show * (style?.lift ?? 0);
  const wrist = [12.5 + 2 * show + bounce, -16 - lift];
  line(ctx, [[7.8, -24], [10.5, -21], wrist], '#286f8a', 5.3);
  line(ctx, [[8.1, -24.4], [10.9, -21.35], [wrist[0], wrist[1] - .35]], '#69bdb9', 3.1);
  ellipse(ctx, [wrist[0] + .6, wrist[1] + .1, 2.4, 2.2], '#f3b58e');
  if (show > 0) prop(ctx, style, wrist[0] + 2.1, wrist[1] - 2.6);
}

function shadow(ctx, pose) {
  ellipse(ctx, [3.5, 1, 19, 5.7], 'rgba(26,65,63,.10)', -.08);
  ellipse(ctx, [2, .45, 13, 3.75], 'rgba(25,50,61,.20)', -.07);
  if (pose.action === 'idle') return;
  ctx.beginPath();
  ctx.ellipse(1.3, 1, 22 + 2 * pose.progress, 7.1 + pose.progress, 0, .1, Math.PI * 2.02);
  ctx.strokeStyle = 'rgba(255,244,180,.77)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

function actorScale(frame, compact) {
  return frame.width / frame.view.span / 51 * (!compact && frame.width >= 650 ? 1.15 : 1);
}

function resident(ctx, frame, pose, { reduced, compact }) {
  const spot = project(pose.point, frame);
  const scale = actorScale(frame, compact);
  const stride = Math.sin(pose.stride) * pose.effort;
  const bounce = Math.abs(stride) * 2.2 + (reduced ? 0 : Math.sin(frame.time * 3.4) * .65);
  ctx.save();
  ctx.translate(spot.x, spot.y);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  shadow(ctx, pose);
  ctx.scale(pose.facing, 1);
  foot(ctx, -4.7, -stride, true);
  foot(ctx, 4.3, stride, false);
  ctx.translate(0, -bounce);
  ctx.rotate(stride * .055);
  pack(ctx);
  jacket(ctx);
  gesture(ctx, pose, -stride * 2.6);
  head(ctx, frame.time);
  cap(ctx);
  ctx.restore();
}

function sparkle(ctx, x, y, radius, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(radius, radius);
  shape(ctx, 'M 0 -1 Q .2 -.2 1 0 Q .2 .2 0 1 Q -.2 .2 -1 0 Q -.2 -.2 0 -1 Z', color);
  ctx.restore();
}

function actionTrail(ctx, frame, pose, reduced) {
  const style = props[pose.action];
  if (!style || frame.width / frame.view.span < 17 || (pose.progress <= .14 && !reduced)) return;
  const point = project(pose.point, frame);
  const scale = Math.min(1.45, frame.width / frame.view.span / 51);
  const t = reduced ? .62 : pose.progress;
  ctx.save();
  ctx.translate(point.x, point.y);
  ctx.scale(scale, scale);
  ctx.globalAlpha = Math.min(1, (t - .1) * 5) * (1 - Math.max(0, t - .74) * 2.5);
  const sign = pose.facing;
  sparkle(ctx, sign * (26 + 6 * t), -42 - 15 * t, 3.7, '#fff5aa');
  sparkle(ctx, sign * (19 + 8 * t), -34 - 12 * t, 2, '#fffdea');
  if (style.kind === 'check') sparkle(ctx, sign * (33 + 8 * t), -32 - 15 * t, 2.4, '#d3ffea');
  ctx.restore();
}

function drawDemoCue(ctx, frame, pose, cue, viewport) {
  const reveal = Math.min(1, pose.progress * 8);
  if (!reveal) return;
  const bounce = 1 - (1 - reveal) ** 2;
  const scale = actorScale(frame, false);
  const { x, y } = project(pose.point, frame);
  ctx.save();
  ctx.font = '700 12px system-ui, "Microsoft JhengHei", sans-serif';
  const width = Math.ceil(ctx.measureText(cue.text).width) + 36;
  const side = Math.max(11, 17 * scale);
  const right = x - width - side < 9 || (pose.facing < 0 && x + side + width < frame.width - 9);
  const left = right ? x + side : x - width - side;
  const top = Math.max(viewport.top + 9, y - Math.max(54, 70 * scale));
  ctx.translate(left + width / 2, top + (1 - bounce) * 5);
  ctx.scale(.93 + .07 * bounce, .93 + .07 * bounce);
  ctx.translate(-width / 2, 0);
  ctx.globalAlpha = bounce;
  ctx.shadowColor = 'rgba(38,68,91,.24)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2.5;
  round(ctx, [0, 0, width, 25], 9, '#fffcf1');
  ctx.shadowColor = 'transparent';
  const tail = right ? 8 : width - 8;
  ctx.save();
  ctx.translate(tail, 24);
  ctx.scale(right ? 1 : -1, 1);
  shape(ctx, 'M -3 -2 L 7 -2 Q 3 2 -2 5 Q -4 6 -3 3 Z', '#fffcf1');
  ctx.restore();
  ctx.translate(13, 12.4);
  iconMark(ctx, cue.icon, cue.icon === 'check' ? '#3d967a' : '#4178bb');
  ctx.fillStyle = navy;
  ctx.textBaseline = 'middle';
  ctx.fillText(cue.text, 13.5, .7);
  ctx.restore();
}

function bird(ctx, x, y, size, flap) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  ctx.rotate(-.16);
  ctx.beginPath();
  ctx.moveTo(-7, -4 * flap);
  ctx.quadraticCurveTo(-2, -3.8 * flap - 1, 0, 1.2);
  ctx.quadraticCurveTo(3.1, -4.1 * flap - 1, 8, -5 * flap);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#f8ffff';
  ctx.lineWidth = 1.65;
  ctx.stroke();
  ellipse(ctx, [.75, 1.5, 1.1, .68], '#5b8291');
  ctx.restore();
}

function birds(ctx, frame, reduced) {
  if (frame.width / frame.view.span < 23) return;
  const time = frame.time;
  const drift = Math.sin(time * .14);
  for (const [origin, y, z, rate] of [[-8.9, 5.25, 3.03, .6], [8.1, 5.9, 3.18, -.7]]) {
    const spot = project([origin + drift * 1.55, y + Math.sin(time * .31 + rate) * .22, z], frame);
    const size = Math.min(1.22, frame.width / frame.view.span / 48);
    const flap = reduced ? .68 : .34 + .66 * Math.sin(time * 9.5 + rate);
    bird(ctx, spot.x, spot.y, size, flap);
    bird(ctx, spot.x - 13 * size, spot.y + 6 * size, size * .63, flap * .72 + .22);
  }
}

function labels(ctx, frame, current, viewport) {
  ctx.font = '600 12px system-ui, "Microsoft JhengHei", sans-serif';
  ctx.textBaseline = 'middle';
  for (const [key, info] of Object.entries(islandSites)) {
    const { x, y } = project(info.label, frame);
    const active = current === key;
    const width = ctx.measureText(info.name).width + 29;
    if (x - width / 2 < 6 || x + width / 2 > frame.width - 6) continue;
    if (y < viewport.top + 12 || y > frame.height - viewport.bottom - 11) continue;
    round(ctx, [x - width / 2, y - 10, width, 20], 10, active ? '#fbfcf1' : 'rgba(239,253,254,.83)');
    ellipse(ctx, [x - width / 2 + 10.5, y, active ? 3.3 : 2.5, active ? 3.3 : 2.5], info.color);
    ctx.fillStyle = active ? navy : '#365b6d';
    ctx.fillText(info.name, x - width / 2 + 18, y + .45);
  }
}

export function drawActors(ctx, frame, pose, input, viewport) {
  ctx.clearRect(0, 0, frame.width, frame.height);
  birds(ctx, frame, input.reduced);
  if (pose) {
    resident(ctx, frame, pose, input);
    actionTrail(ctx, frame, pose, input.reduced);
    const cue = demoCue(input, pose);
    if (cue) drawDemoCue(ctx, frame, pose, cue, viewport);
  }
  if (!input.compact) labels(ctx, frame, pose?.walking ? input.from : input.site, viewport);
}
