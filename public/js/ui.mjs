// DOM building and formatting. Text always goes in as text nodes, so nothing from the API can become markup.
import { keepPlaces } from './focus.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const LOCALE = 'zh-TW';

function setProperty(node, name, value) {
  if (value == null || value === false) return;
  if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
  else if (name === 'style') for (const [key, part] of Object.entries(value)) node.style.setProperty(key, part);
  else if (name === 'value') node.value = value;
  else node.setAttribute(name, value === true ? '' : value);
}

function build(node, props, children) {
  for (const [name, value] of Object.entries(props ?? {})) setProperty(node, name, value);
  fill(node, ...children);
  return node;
}

// Replace everything inside a node. Children may be nodes, text, numbers, nested arrays, null or false. Whatever had
// the focus, or an open menu, is found again afterwards.
export function fill(node, ...children) {
  const findAgain = keepPlaces(node);
  node.replaceChildren(...children.flat(Infinity).filter((child) => child != null && child !== false));
  findAgain();
  return node;
}

// The parts that can be folded, each by its title and the line it is in: 「他看得到的留言板，3 則」 is the same part when
// there are 4. Of several with the same title, the first stays the first.
function foldedParts(node) {
  const parts = new Map();
  for (const part of node.querySelectorAll('details')) {
    const title = `${part.closest('[data-focus]')?.dataset.focus} ${part.querySelector('summary').textContent.replace(/\d+/g, '')}`;
    let count = 1;
    while (parts.has(`${title} ${count}`)) count += 1;
    parts.set(`${title} ${count}`, part);
  }
  return parts;
}

// The same, and what somebody did with the parts stays: how far those marked data-scroll were scrolled, and which
// details are open.
export function refill(node, ...children) {
  const places = new Map([...node.querySelectorAll('[data-scroll]')].map((part) => [part.dataset.scroll, part.scrollTop]));
  const folded = new Map([...foldedParts(node)].map(([name, { open }]) => [name, open]));
  fill(node, ...children);
  for (const [name, part] of foldedParts(node)) part.open = folded.get(name) ?? part.open;
  for (const part of node.querySelectorAll('[data-scroll]')) part.scrollTop = places.get(part.dataset.scroll) ?? 0;
}

// h('button.btn', { type: 'button', onclick: go }, '開始')
export function h(selector, props, ...children) {
  const [tag, ...classes] = selector.split('.');
  const node = document.createElement(tag || 'div');
  if (classes.length) node.className = classes.join(' ');
  return build(node, props, children);
}

// The same for SVG elements: s('line.grid', { x1: 0, x2: 10 })
export function s(selector, props, ...children) {
  const [tag, ...classes] = selector.split('.');
  const node = document.createElementNS(SVG_NS, tag);
  if (classes.length) node.setAttribute('class', classes.join(' '));
  return build(node, props, children);
}

export const UNKNOWN = '未知';

const integers = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });
const percents = new Intl.NumberFormat(LOCALE, { style: 'percent', maximumFractionDigits: 0 });
const clock = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = new Intl.DateTimeFormat(LOCALE, { month: 'numeric', day: 'numeric' });
const full = new Intl.DateTimeFormat(LOCALE, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const known = (value, format) => (value == null ? UNKNOWN : format(value));

export const formatNumber = (value) => known(value, (number) => integers.format(number));
export const formatShare = (value) => known(value, (number) => percents.format(number));
export const formatDate = (at) => known(at, (value) => full.format(new Date(value)));

// Today shows the time, another day shows the date and the time.
export function formatMoment(at) {
  if (at == null) return UNKNOWN;
  const date = new Date(at);
  const isToday = date.toDateString() === new Date().toDateString();
  return isToday ? clock.format(date) : `${day.format(date)} ${clock.format(date)}`;
}

const MINUTE = 60_000;
const STEPS = [[60 * 24, '天'], [60, '小時'], [1, '分鐘']];

function formatSpan(milliseconds) {
  const minutes = Math.floor(milliseconds / MINUTE);
  const step = STEPS.find(([size]) => minutes >= size);
  return step ? `${Math.floor(minutes / step[0])} ${step[1]}` : null;
}

function relativeText(at) {
  const difference = Date.now() - new Date(at).getTime();
  const span = formatSpan(Math.abs(difference));
  if (!span) return difference >= 0 ? '剛剛' : '不到 1 分鐘';
  return difference >= 0 ? `${span}前` : `還有 ${span}`;
}

// 「3 分鐘前」 for the past and 「還有 12 分鐘」 for the future. The shell keeps these fresh.
export function timeAgo(at) {
  if (at == null) return h('span', null, UNKNOWN);
  return h('time', { datetime: at, title: formatDate(at), 'data-relative': true }, relativeText(at));
}

export function refreshTimes(root = document) {
  for (const node of root.querySelectorAll('time[data-relative]')) node.textContent = relativeText(node.dateTime);
}
