// Plots with axes: line and bar (grouped or stacked), each with a crosshair readout and a table view.
import { hideReadout, legend, linePath, lineRuns, noteMark, responsive, showReadout, startAt } from './charts.mjs';
import { iconButton, pager, table } from './components.mjs';
import { fill, formatNumber, h, s } from './ui.mjs';

const TOP = 22;
const BOTTOM = 24;
const DIGIT = 7.2;
const BAR_LIMIT = 24;
const TICK_GAP = 44;

const SERIES = Array.from({ length: 8 }, (unused, index) => `var(--cat-${index + 1})`);
const colored = (series) => series.map((item, index) => ({ ...item, color: item.color ?? SERIES[index % SERIES.length] }));

const isKnown = (value) => value != null;
const sumAt = (series, index) => series.reduce((sum, { values }) => sum + (values[index] ?? 0), 0);

// Round steps of 1, 2 or 5, and never a fraction when the data has none.
function scaleTicks(minimum, maximum, room, whole) {
  const rough = (maximum - minimum || 1) / Math.max(1, Math.floor(room / TICK_GAP));
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(whole ? 1 : 0, [1, 2, 5, 10].map((size) => size * power).find((size) => size >= rough));
  const first = Math.floor(minimum / step) * step;
  const last = Math.max(first + step, Math.ceil(maximum / step) * step);
  return Array.from({ length: Math.round((last - first) / step) + 1 }, (unused, index) => first + index * step);
}

function measure({ x, series, stacked, fromZero, limit }, width, height) {
  const values = series.flatMap((item) => item.values).filter(isKnown);
  const tops = stacked ? x.map((unused, index) => sumAt(series, index)) : values;
  const all = [...tops, ...(fromZero ? [0] : []), ...(limit ? [limit.value] : [])];
  const ticks = scaleTicks(Math.min(...all), Math.max(...all), height - TOP - BOTTOM, all.every(Number.isInteger));
  const left = Math.max(...ticks.map((tick) => formatNumber(tick).length)) * DIGIT + 10;
  const [low, high] = [ticks[0], ticks.at(-1)];
  const band = (width - left) / x.length;
  return {
    ticks, left, band, width, base: height - BOTTOM,
    xAt: (index) => left + band * (index + 0.5),
    yAt: (value) => height - BOTTOM - ((value - low) / (high - low)) * (height - TOP - BOTTOM),
  };
}

function axes({ x, xLabel, yLabel }, box) {
  const longest = Math.max(...x.map((name) => String(name).length)) * 12 + 10;
  const every = Math.ceil(longest / box.band);
  const numeric = x.every((name) => typeof name === 'number');
  return [
    ...box.ticks.map((tick, index) => [
      s(index ? 'line.grid' : 'line.axis', { x1: box.left, x2: box.width, y1: box.yAt(tick), y2: box.yAt(tick) }),
      s('text.num', { x: box.left - 8, y: box.yAt(tick) + 4, 'text-anchor': 'end' }, formatNumber(tick)),
    ]).flat(),
    yLabel && s('text', { x: 0, y: 10 }, yLabel),
    xLabel && s('text', { x: 0, y: box.base + 18 }, xLabel),
    ...x.map((name, index) => index % every === 0 && s(numeric ? 'text.num' : 'text', { x: box.xAt(index), y: box.base + 18, 'text-anchor': 'middle' }, name)),
  ];
}

// Drawn last, so neither the line nor its name hides behind a bar.
const drawLimit = ({ limit }, box) => (limit ? [
  s('line.limit', { x1: box.left, x2: box.width, y1: box.yAt(limit.value), y2: box.yAt(limit.value) }),
  s('text.is-strong', { x: box.left + 2, y: box.yAt(limit.value) - 6 }, `${limit.label} ${formatNumber(limit.value)}`),
] : []);

function drawLines({ series }, box) {
  return series.flatMap(({ values, color }) => {
    const runs = lineRuns(values, (value, index) => ({ x: box.xAt(index), y: box.yAt(value) }));
    const end = runs.at(-1)?.at(-1);
    return [...runs.map((run) => s('path.line', { d: linePath(run), style: { '--c': color } })), end && s('circle.dot', { cx: end.x, cy: end.y, r: 4.5, style: { '--c': color } })];
  });
}

// Square at the baseline, rounded at the data end.
function barPath(left, right, top, base) {
  const radius = Math.min(4, (right - left) / 2, base - top);
  return `M${left} ${base}V${top + radius}Q${left} ${top} ${left + radius} ${top}H${right - radius}Q${right} ${top} ${right} ${top + radius}V${base}Z`;
}

function drawGroups({ series }, box) {
  const size = Math.max(2, Math.min(BAR_LIMIT, (box.band * 0.72) / series.length - 2));
  const start = -((size + 2) * series.length - 2) / 2;
  return series.flatMap(({ values, color }, order) => values.map((value, index) => {
    if (!value) return null;
    const left = box.xAt(index) + start + order * (size + 2);
    return s('path.bar', { d: barPath(left, left + size, box.yAt(value), box.base), style: { '--c': color } });
  }));
}

function drawStacks({ x, series }, box) {
  const half = Math.min(BAR_LIMIT, box.band * 0.62) / 2;
  return x.flatMap((unused, index) => {
    const present = series.filter(({ values }) => values[index]);
    let below = 0;
    return present.map(({ values, color }, order) => {
      const [bottom, top] = [box.yAt(below), box.yAt(below += values[index])];
      const [left, right] = [box.xAt(index) - half, box.xAt(index) + half];
      const isTop = order === present.length - 1;
      const d = isTop ? barPath(left, right, top, bottom) : `M${left} ${bottom}V${top + 2}H${right}V${bottom}Z`;
      return s('path.bar', { d, style: { '--c': color } });
    });
  });
}

// A crosshair that snaps to the nearest position. Arrow keys move it, so the numbers do not depend on a mouse.
function addCrosshair(node, plot, getBox) {
  let current = startAt(plot.label, plot.x);
  let hair;
  const show = (index) => {
    const box = getBox();
    if (!box) return;
    current = Math.max(0, Math.min(plot.x.length - 1, index));
    noteMark(plot.label, plot.x[current]);
    hair?.remove();
    hair = s('line.axis', { x1: box.xAt(current), x2: box.xAt(current), y1: TOP - 6, y2: box.base });
    node.firstChild.prepend(hair);
    const place = node.getBoundingClientRect();
    const title = [plot.xLabel, plot.x[current]].filter(isKnown).join(' ');
    showReadout(node, { title, rows: plot.series.map(({ name, values, color }) => ({ label: name, value: values[current], color, line: plot.line })) }, place.left + box.xAt(current), place.top + TOP);
  };
  const hide = () => { hair?.remove(); hideReadout(); };
  node.tabIndex = 0;
  node.addEventListener('pointermove', (event) => {
    const box = getBox();
    if (box) show(Math.floor((event.clientX - node.getBoundingClientRect().left - box.left) / box.band));
  });
  node.addEventListener('pointerleave', hide);
  node.addEventListener('blur', hide);
  node.addEventListener('focus', () => node.matches(':focus-visible') && show(current));
  node.addEventListener('keydown', (event) => {
    const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: plot.x.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    show(next);
  });
}

function plotNode(plot, draw) {
  let box = null;
  const node = responsive('div.chart', { label: plot.label, height: plot.height }, (width, height) => {
    box = measure(plot, width, height);
    return [...axes(plot, box), ...draw(plot, box), ...drawLimit(plot, box)].filter(Boolean);
  });
  if (!plot.height) node.style.height = '100%';
  addCrosshair(node, plot, () => box);
  return node;
}

const PAGE = 50; // rows of numbers that are shown at once

function plotTable({ label, x, xLabel, series }, start, onMove) {
  const from = start < x.length ? start : 0;
  const rows = x.slice(from, from + PAGE).map((name, index) => ({ name, index: from + index }));
  return [
    x.length > PAGE && h('p.pager-row', null, pager({ from, shown: rows.length, total: x.length }, { size: PAGE, name: label, onMove })),
    table({
      label, rows,
      columns: [{ label: xLabel ?? '', cell: ({ name }) => name }, ...series.map(({ name, values }) => ({ label: name, number: true, cell: ({ index }) => formatNumber(values[index]) }))],
    }),
  ];
}

// The charts the admin switched to numbers, by label, and the first row that is shown. They stay that way when their
// data changes.
const asNumbers = new Map();

// Legend on the left, a switch to the exact numbers on the right.
function withTable(plot, draw) {
  const body = h('div.scroll');
  const swap = h('span');
  const turnTo = (from) => {
    asNumbers.set(plot.label, from);
    show();
  };
  const flip = () => {
    if (asNumbers.delete(plot.label)) show();
    else turnTo(0);
  };
  const show = () => {
    const asTable = asNumbers.has(plot.label);
    fill(body, asTable ? plotTable(plot, asNumbers.get(plot.label), turnTo) : plotNode(plot, draw));
    fill(swap, iconButton(asTable ? 'chart' : 'table', asTable ? '看圖' : '看數字', { small: true, onclick: flip }));
  };
  show();
  return h('div.chart-panel', null, h('header', null, plot.series.length > 1 ? legend(plot.series.map(({ name, color }) => ({ label: name, color })), { line: plot.line }) : h('span.grow'), swap), body);
}

const hasData = ({ x, series }) => x.length > 0 && series.some(({ values }) => values.some(isKnown));

// Options for both: { label, x: [1, 2], series: [{ name, values, color? }], xLabel, yLabel, limit: { label, value }, height }.
// Without a height the plot fills its container. Both return null when there is nothing to draw, so the page can show an empty state.
export function lineChart({ series, fromZero = false, ...plot }) {
  const ready = { ...plot, fromZero, line: true, series: colored(series) };
  return hasData(ready) ? withTable(ready, drawLines) : null;
}

export function barChart({ series, stacked = false, ...plot }) {
  const ready = { ...plot, stacked, fromZero: true, series: colored(series) };
  return hasData(ready) ? withTable(ready, stacked ? drawStacks : drawGroups) : null;
}

// Draws one entry of `board.charts` from the world API. colorOf(series) may give a color, for example a resident's own.
export function boardChart(spec, { colorOf, height } = {}) {
  const draw = spec.type === 'line' ? lineChart : barChart;
  return draw({ label: spec.title, x: spec.x, xLabel: spec.x_label, yLabel: spec.y_label, height, series: spec.series.map((item) => ({ ...item, color: colorOf?.(item) })) });
}
