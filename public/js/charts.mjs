// Small figures that need no axis: sparkline, mini bars, segmented bar, ranked bars, heat grid and round track.
// The plots with axes are in plots.mjs. A null value means unknown and is never drawn as zero.
import { fill, formatNumber, formatShare, h, s, UNKNOWN } from './ui.mjs';

// ---- Shared by every chart ----

// Redraws at the real pixel size whenever the box changes. draw(width, height) returns SVG nodes.
export function responsive(selector, { label, height }, draw) {
  const node = h(selector, { role: 'img', 'aria-label': label, style: height ? { height: `${height}px` } : {} });
  new ResizeObserver(([{ contentRect: { width, height: tall } }]) => {
    if (width > 0 && tall > 0) fill(node, s('svg', { width, height: tall, 'aria-hidden': true }, draw(width, tall)));
  }).observe(node);
  return node;
}

let bubble;

const readoutRow = ({ label, value, color, line }) => h('div', null,
  color && h(`span.key${line ? '.is-line' : ''}`, { style: { '--c': color } }), label, h('strong', null, typeof value === 'number' ? formatNumber(value) : value ?? UNKNOWN));

// content: { title, rows: [{ label, value, color, line }] }
export function showReadout(content, x, y) {
  bubble ??= document.body.appendChild(h('div.tooltip', { popover: 'manual', role: 'status' }));
  fill(bubble, content.title && h('b', null, content.title), content.rows.map(readoutRow));
  if (bubble.matches(':popover-open')) bubble.hidePopover();
  bubble.showPopover();
  const { width, height } = bubble.getBoundingClientRect();
  bubble.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - width - 8))}px`;
  bubble.style.top = `${y + 18 + height > innerHeight ? y - height - 10 : y + 18}px`;
}

export const hideReadout = () => bubble?.matches(':popover-open') && bubble.hidePopover();

// Hover or keyboard focus on a mark shows its numbers.
function withReadout(node, content) {
  const atNode = () => {
    const box = node.getBoundingClientRect();
    showReadout(content, box.left, box.bottom - 12);
  };
  node.addEventListener('pointermove', (event) => showReadout(content, event.clientX, event.clientY));
  node.addEventListener('pointerleave', hideReadout);
  node.addEventListener('focus', atNode);
  node.addEventListener('blur', hideReadout);
  return node;
}

// items: [{ label, color, value }]. The value is optional; line draws a stroke instead of a square.
export const legend = (items, { line } = {}) => h('ul.legend', null, items.map(({ label, color, value }) => h('li', null,
  h(`span.key${line ? '.is-line' : ''}`, { style: { '--c': color } }), label, value !== undefined && h('span.num', null, formatNumber(value)))));

const total = (items) => items.reduce((sum, { value }) => sum + (value ?? 0), 0);
const largest = (items) => Math.max(1, ...items.map(({ value }) => value ?? 0));

// ---- Figures ----

const flat = (minimum, maximum) => (maximum === minimum ? 1 : maximum - minimum);

// Unbroken runs of known values: [[{ x, y }, …], …]. Unknown values leave a gap.
export function lineRuns(values, place) {
  const runs = [[]];
  for (const [index, value] of values.entries()) {
    if (value == null) runs.push([]);
    else runs.at(-1).push(place(value, index));
  }
  return runs.filter((run) => run.length);
}

export const linePath = (run) => run.map(({ x, y }, index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');

// sparkline([1, 3, 2, null, 5], { label: '每回合的決定數' })
export function sparkline(values, { label, color = 'var(--neutral)', height = 32 }) {
  const known = values.filter((value) => value != null);
  if (known.length < 2) return null;
  const [minimum, maximum] = [Math.min(...known), Math.max(...known)];
  return responsive('div.chart', { label, height }, (width, tall) => {
    const place = (value, index) => ({ x: 2 + (index / (values.length - 1)) * (width - 8), y: tall - 5 - ((value - minimum) / flat(minimum, maximum)) * (tall - 10) });
    const runs = lineRuns(values, place);
    const end = runs.at(-1).at(-1);
    return [...runs.map((run) => s('path.line', { d: linePath(run), style: { '--c': color } })), s('circle.dot', { cx: end.x, cy: end.y, r: 4, style: { '--c': color } })];
  });
}

// One small bar per thing, for a tile. items: [{ label, value, color }]
export function miniBars(items, { label, height = 32, unit = '' }) {
  const top = largest(items);
  return h('div.mini-bars', { role: 'img', 'aria-label': `${label}：${items.map((item) => `${item.label} ${formatNumber(item.value)}`).join('、')}`, style: { '--h': `${height}px` } },
    items.map((item) => withReadout(h(`i${item.value ? '' : '.is-zero'}`, { style: { '--c': item.color ?? 'var(--neutral)', '--v': `${((item.value ?? 0) / top) * 100}%` } }),
      { title: label, rows: [{ label: item.label, value: item.value == null ? UNKNOWN : `${formatNumber(item.value)}${unit}` }] })));
}

// Shares of one whole. parts: [{ label, value, color }]. Parts at zero stay in the legend and draw nothing.
export function segmentBar(parts, { label, withLegend = true }) {
  const whole = total(parts);
  const drawn = parts.filter(({ value }) => value > 0);
  const bar = h(`div.segments${whole ? '' : '.is-empty'}`, { role: 'img', 'aria-label': `${label}：${parts.map((part) => `${part.label} ${formatNumber(part.value)}`).join('、')}` },
    drawn.map((part) => withReadout(h('i', { style: { '--n': part.value, '--c': part.color } }), { title: label, rows: [{ label: part.label, value: `${formatNumber(part.value)}（${formatShare(part.value / whole)}）`, color: part.color }] })));
  return h('div.segment-block', null, bar, withLegend && legend(parts));
}

// Horizontal bars with names, longest scale shared. items: [{ label, value, color }]; label may be a node such as person().
export function rankBars(items, { label, unit = '' }) {
  const top = largest(items);
  return h('div.rank', { role: 'group', 'aria-label': label }, items.map((item) => [
    h('span', null, item.label),
    h('span.rank-bar', { style: { '--c': item.color ?? 'var(--neutral)', '--v': (item.value ?? 0) / top } },
      item.value != null && h(`i${item.value ? '' : '.is-zero'}`), h('span.num', null, `${formatNumber(item.value)}${item.value == null ? '' : unit}`)),
  ]));
}

// Rows by columns, one hue. rows: ['小滿'], columns: [1, 2, 3], values: [[0, 2, null]]
export function heatGrid({ label, rows, columns, values, tone = 'world', unit = '' }) {
  const top = Math.max(1, ...values.flat().map((value) => value ?? 0));
  const cell = (value, row, column) => withReadout(
    h(`i${value == null ? '.is-unknown' : value ? '' : '.is-zero'}`, { style: { '--v': (value ?? 0) / top } }),
    { title: `${rows[row]}，${columns[column]}`, rows: [{ label, value: value == null ? UNKNOWN : `${formatNumber(value)}${unit}` }] },
  );
  return h(`div.heat.t-${tone}`, { role: 'img', 'aria-label': label, style: { 'grid-template-columns': `max-content repeat(${columns.length}, minmax(10px, 40px))` } },
    h('span'), columns.map((column) => h('span.heat-col', null, column)),
    rows.map((row, index) => [h('span', null, row), values[index].map((value, column) => cell(value, index, column))]));
}

// The rounds of one world, or the residents of a world without rounds.
// slots: [{ label, state: 'past' | 'now' | 'open', parts: [{ label, value, color }] }]
// full is the value that fills a column, for example the number of residents; without it the tallest column does.
// baseline is the colour under the slots that have passed.
export function track(slots, { label, height = 34, full, baseline = 'var(--world)' }) {
  const top = full ?? Math.max(1, ...slots.map(({ parts = [] }) => total(parts)));
  const column = ({ label: name, state, parts = [] }) => {
    const node = h(`span.track-slot.is-${state}`, null, parts.filter(({ value }) => value).map((part) => h('i', { style: { '--v': part.value / top, '--c': part.color } })));
    return state === 'open' ? node : withReadout(node, { title: name, rows: parts });
  };
  return h('div.track', { role: 'img', 'aria-label': label, style: { '--h': `${height}px`, '--base': baseline } }, slots.map(column));
}
