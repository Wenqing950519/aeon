// The window itself never scrolls, only parts of the page do. So the keys and the wheel would do nothing until such a
// part has the focus or the pointer. Here they move the part a person means, and going back finds the place again.
const KEYS = { PageDown: 1, PageUp: -1, End: 1, Home: -1, ArrowDown: 1, ArrowUp: -1, ' ': 1 };
const LINE = 40;
const PAGE = 0.88;
const PARTS = '.sheet, .scroll, .table-wrap, .overlay-body';
// Places that use these keys themselves, and the ones that a space presses.
const TYPING = 'input, textarea, select, [contenteditable], [role="tablist"], [role="menu"], [role="listbox"]';
const PRESSED = 'button, summary, [role="button"], tr[tabindex]';

// Which way a key goes: { to: 'end' | 'start' } or { by: 'page' | 'line', way: 1 | -1 }. Null for any other key.
export function moveOf({ key, shiftKey, ctrlKey, altKey, metaKey }) {
  if (!Object.hasOwn(KEYS, key) || ctrlKey || altKey || metaKey || (shiftKey && key !== ' ')) return null;
  if (key === 'Home' || key === 'End') return { to: key === 'End' ? 'end' : 'start', way: KEYS[key] };
  return { by: key.startsWith('Arrow') ? 'line' : 'page', way: shiftKey ? -1 : KEYS[key] };
}

const canScroll = (node) => node.scrollHeight > node.clientHeight + 1 && getComputedStyle(node).overflowY !== 'visible' && getComputedStyle(node).overflowY !== 'hidden';
const hasRoom = (node, way) => (way > 0 ? node.scrollTop + node.clientHeight < node.scrollHeight - 1 : node.scrollTop > 0);

function partAround(node) {
  for (let part = node; part instanceof Element; part = part.parentElement) if (canScroll(part)) return part;
  return null;
}

// Down: the whole sheet first, then its largest part. Up: the other way round, so both ends can be reached.
function partMeant(way) {
  const front = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.querySelector('.sheet');
  if (!front) return null;
  const parts = [...(front.matches(PARTS) ? [front] : []), ...front.querySelectorAll(PARTS)].filter(canScroll);
  const size = (part) => (part === front ? Infinity : part.clientWidth * part.clientHeight);
  const sorted = parts.toSorted((left, right) => (size(right) - size(left)) * way);
  return sorted.find((part) => hasRoom(part, way)) ?? null;
}

const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function move(part, { to, by, way }, isHeld) {
  const top = to === 'end' ? part.scrollHeight : 0;
  const step = by === 'line' ? LINE : part.clientHeight * PAGE;
  part.scrollTo({ top: to ? top : part.scrollTop + step * way, behavior: isHeld || isCalm() ? 'instant' : 'smooth' });
}

export function scrollWithKeysAndWheel() {
  let pointed = null;
  document.addEventListener('pointerdown', ({ target }) => { pointed = target; }, true);
  document.addEventListener('keydown', (event) => {
    const wanted = moveOf(event);
    const active = document.activeElement;
    if (!wanted || event.defaultPrevented || active?.closest(TYPING) || (event.key === ' ' && active?.closest(PRESSED))) return;
    // The browser itself moves the part around what has the focus.
    if (active && active !== document.body && !active.matches('.sheet') && partAround(active)) return;
    const around = active === document.body && pointed?.isConnected ? partAround(pointed) : null;
    const part = around && hasRoom(around, wanted.way) ? around : partMeant(wanted.way);
    if (!part) return;
    event.preventDefault();
    move(part, wanted, event.repeat);
  });
  document.addEventListener('wheel', ({ target, deltaY, deltaMode, ctrlKey }) => {
    if (ctrlKey || !deltaY || partAround(target)) return;
    partMeant(Math.sign(deltaY))?.scrollBy({ top: deltaMode === WheelEvent.DOM_DELTA_LINE ? deltaY * LINE : deltaY });
  }, { passive: true });
}

// Where every page was left, found again by going back or forward. The number of an entry stays in the browser's history.
const left = new Map();
let entries = 0;

// Marks the entry that is open now. Returns its number, and whether somebody was here before.
export function openEntry() {
  const known = history.state?.entry;
  if (known !== undefined && left.has(known)) return { entry: known, wasOpen: true };
  entries = Math.max(entries, known ?? 0) + 1;
  history.replaceState({ entry: entries }, '');
  return { entry: entries, wasOpen: false };
}

const partsOf = (sheet) => [...sheet.querySelectorAll('[data-scroll]')];

export const rememberPlace = (entry, sheet) => left.set(entry, { top: sheet.scrollTop, parts: new Map(partsOf(sheet).map((part) => [part.dataset.scroll, part.scrollTop])) });

export function returnToPlace(entry, sheet) {
  const place = left.get(entry);
  if (!place) return;
  for (const part of partsOf(sheet)) part.scrollTop = place.parts.get(part.dataset.scroll) ?? 0;
  sheet.scrollTop = place.top;
}
