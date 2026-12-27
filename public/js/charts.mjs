// Small figures that need no axis: sparkline, mini bars, segmented bar, ranked bars and round track.
// The plots with axes are in plots.mjs. A null value means unknown and is never drawn as zero.
import { follow } from './focus.mjs';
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
let leave; // stops watching the mark that the bubble belongs to

const readoutRow = ({ label, value, color, line }) => h('div', null,
  color && h(`span.key${line ? '.is-line' : ''}`, { style: { '--c': color } }), label, h('strong', null, typeof value === 'number' ? formatNumber(value) : value ?? UNKNOWN));

// The bubble says more about one mark, and goes when the mark does: with a redraw, or with the whole page.
// content: { title, rows: [{ label, value, color, line }] }
export function showReadout(mark, content, x, y) {
  bubble ??= document.body.appendChild(h('div.tooltip', { popover: 'manual', role: 'status' }));
  fill(bubble, content.title && h('b', null, content.title), content.rows.map(readoutRow));
  if (bubble.matches(':popover-open')) bubble.hidePopover();
  bubble.showPopover();
  const { width, height } = bubble.getBoundingClientRect();
  bubble.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - width - 8))}px`;
  bubble.style.top = `${y + 18 + height > innerHeight ? y - height - 10 : y + 18}px`;
  leave?.();
  leave = follow(mark, hideReadout);
}

export function hideReadout() {
  leave?.();
  if (bubble?.matches(':popover-open')) bubble.hidePopover();
}

// The mark somebody looked at last, by the title of its figure and its own name. A figure that is drawn again goes on
// from there.
let last = {};
export const noteMark = (figure, name) => { last = { figure, name }; };
export function startAt(figure, names) {
  const index = last.figure === figure ? names.indexOf(last.name) : -1;
  return index < 0 ? names.length - 1 : index;
}

// Each mark by its name, and what the bubble says about it. An empty value says that the label is all there is to know.
const readings = new WeakMap();

function withReadout(node, name, content) {
  readings.set(node, { name, content });
  node.addEventListener('pointermove', (event) => showReadout(node, content, event.clientX, event.clientY));
  node.addEventListener('pointerleave', hideReadout);
  return node;
}

// The same numbers by keyboard: the figure is one stop for the Tab key, and the arrows go from mark to mark. Not for a
// figure in a row that is a link itself; the page behind the link has it too.
function withKeys(figure, label) {
  const marks = [...figure.children].filter((mark) => readings.has(mark));
  if (!marks.length) return figure;
  let now = startAt(label, marks.map((mark) => readings.get(mark).name));
  const show = () => {
    const { name, content } = readings.get(marks[now]);
    const { left, bottom } = marks[now].getBoundingClientRect();
    noteMark(label, name);
    showReadout(marks[now], content, left, bottom - 12);
  };
  figure.tabIndex = 0;
  figure.setAttribute('data-focus', label); // its own name holds the numbers, which change
  figure.addEventListener('focus', () => figure.matches(':focus-visible') && show());
  figure.addEventListener('blur', hideReadout);
  figure.addEventListener('keydown', (event) => {
    const next = { ArrowLeft: now - 1, ArrowRight: now + 1, Home: 0, End: marks.length - 1 }[event.key];
    if (!marks[next]) return;
    event.preventDefault();
    now = next;
    show();
  });
  return figure;
}

const LONGEST_LIST = 14; // More would take too long to listen to.
const A_DAY = 24;

// A figure in words, for people who listen to the page: 每天完成的任務：12/25 1，12/26 3. What goes on in time is told
// from its end, because the latest matters most; with isByTime: false the first ones are told. A page that shows a figure
// with more than that has all of its numbers somewhere: in a list, or in a table that opens beside it.
export function inWords(label, items, { isByTime = true, longest = LONGEST_LIST } = {}) {
  if (!items.length) return label;
  const told = isByTime ? items.slice(-longest) : items.slice(0, longest);
  return `${label}${told.length < items.length ? `，${isByTime ? '最近' : '前'} ${told.length} 個` : ''}：${told.join('，')}`;
}

// parts: [{ label, value }]. One part needs no name of its own, and what is zero only counts when everything is.
export function sayParts(name, parts) {
  const some = parts.filter(({ value }) => value);
  const said = parts.length > 1 && some.length ? some.map(({ label, value }) => `${label} ${formatNumber(value)}`).join('、') : formatNumber(parts.length === 1 ? parts[0].value : 0);
  return `${name} ${said}`;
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
  return responsive('div.chart', { label: inWords(label, values.map((value) => formatNumber(value))), height }, (width, tall) => {
    const place = (value, index) => ({ x: 2 + (index / (values.length - 1)) * (width - 8), y: tall - 5 - ((value - minimum) / flat(minimum, maximum)) * (tall - 10) });
    const runs = lineRuns(values, place);
    const end = runs.at(-1).at(-1);
    return [...runs.map((run) => s('path.line', { d: linePath(run), style: { '--c': color } })), s('circle.dot', { cx: end.x, cy: end.y, r: 4, style: { '--c': color } })];
  });
}

// One small bar per thing, for a tile. items: [{ label, value, color }]
// isAlone: it does not stand in a tile or a row that is a link itself.
export function miniBars(items, { label, height = 32, unit = '', isAlone = false }) {
  const top = largest(items);
  const spoken = inWords(label, items.map((item) => sayParts(item.label, [item])), { isByTime: false, longest: A_DAY });
  const figure = h('div.mini-bars', { role: 'img', 'aria-label': spoken, style: { '--h': `${height}px` } },
    items.map((item) => withReadout(h(`i${item.value ? '' : '.is-zero'}`, { style: { '--c': item.color ?? 'var(--neutral)', '--v': `${((item.value ?? 0) / top) * 100}%` } }),
      item.label, { title: label, rows: [{ label: item.label, value: item.value == null ? UNKNOWN : `${formatNumber(item.value)}${unit}` }] })));
  return isAlone ? withKeys(figure, label) : figure;
}

// Shares of one whole. parts: [{ label, value, color }]. Parts at zero stay in the legend and draw nothing.
export function segmentBar(parts, { label }) {
  const whole = total(parts);
  const drawn = parts.filter(({ value }) => value > 0);
  const bar = h(`div.segments${whole ? '' : '.is-empty'}`, { role: 'img', 'aria-label': `${label}：${parts.map((part) => `${part.label} ${formatNumber(part.value)}`).join('、')}` },
    drawn.map((part) => withReadout(h('i', { style: { '--n': part.value, '--c': part.color } }), part.label, { title: label, rows: [{ label: part.label, value: `${formatNumber(part.value)}（${formatShare(part.value / whole)}）`, color: part.color }] })));
  return h('div.segment-block', null, bar, legend(parts));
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

// The rounds of one world, or the residents of a world without rounds.
// slots: [{ label, state: 'past' | 'now' | 'open', parts: [{ label, value, color }], says }]. says replaces the numbers
// of a slot by a word.
// full is the value that fills a column, for example the number of residents; without it the tallest column does.
// baseline is the colour under the slots that have passed. isAlone: it does not stand in a row that is a link itself.
export function track(slots, { label, height = 34, full, baseline = 'var(--world)', isAlone = false, isByTime }) {
  const top = full ?? Math.max(1, ...slots.map(({ parts = [] }) => total(parts)));
  const column = ({ label: name, state, parts = [], says }) => {
    const node = h(`span.track-slot.is-${state}`, null, parts.filter(({ value }) => value).map((part) => h('i', { style: { '--v': part.value / top, '--c': part.color } })));
    return state === 'open' ? node : withReadout(node, name, { title: name, rows: says ? [{ label: says, color: parts[0]?.color, value: '' }] : parts });
  };
  const spoken = inWords(label, slots.filter(({ state }) => state !== 'open').map(({ label: name, parts = [], says }) => (says ? `${name} ${says}` : sayParts(name, parts))), { isByTime });
  const figure = h('div.track', { role: 'img', 'aria-label': spoken, style: { '--h': `${height}px`, '--base': baseline } }, slots.map(column));
  return isAlone ? withKeys(figure, label) : figure;
}
