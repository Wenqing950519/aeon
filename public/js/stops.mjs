// A part of the page that scrolls by itself and holds nothing to press is out of reach for the keyboard. It becomes a
// stop for the Tab key, called after what it belongs to, but only while it really holds more than fits.
const CONTROLS = 'a[href], button, input, select, textarea, summary, [tabindex="0"]';
const ROLLS = ['auto', 'scroll'];
const ADDED = ['tabindex', 'role', 'aria-label', 'data-stop'];

const isOver = (node) => node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1;
const canPress = (node) => !node.disabled && node.getClientRects().length > 0;

function needsStop(node) {
  if (!isOver(node) || node.localName === 'main') return false;
  const { overflowX, overflowY } = getComputedStyle(node);
  const scrolls = (ROLLS.includes(overflowY) && node.scrollHeight > node.clientHeight + 1) || (ROLLS.includes(overflowX) && node.scrollWidth > node.clientWidth + 1);
  return scrolls && ![...node.querySelectorAll(CONTROLS)].some(canPress);
}

const nameFor = (node) => node.closest('[aria-label]')?.getAttribute('aria-label') ?? document.querySelector('h1')?.textContent ?? '';

const before = new Map(); // stop -> what these attributes said before

function addStop(node) {
  before.set(node, ADDED.map((name) => node.getAttribute(name)));
  node.setAttribute('aria-label', nameFor(node));
  if (['div', 'pre'].includes(node.localName) && !node.getAttribute('role')) node.setAttribute('role', 'group');
  node.setAttribute('tabindex', '0');
  node.setAttribute('data-stop', '');
}

function takeStop(node) {
  for (const [index, name] of ADDED.entries()) {
    const value = before.get(node)[index];
    if (value === null) node.removeAttribute(name);
    else node.setAttribute(name, value);
  }
  before.delete(node);
}

// Looks at everything inside root again. The innermost parts come first, because a stop inside is enough for what is around it.
export function markStops(root) {
  for (const node of [...before.keys()]) if (!node.isConnected || (node !== document.activeElement && !needsStop(node))) takeStop(node);
  for (const node of [...root.querySelectorAll('*')].reverse()) if (node.getAttribute('tabindex') !== '0' && needsStop(node)) addStop(node);
}

// Whatever is added, shown or hidden can make a part fit, or no longer fit. All that happens at once is looked at once.
export function followStops() {
  let isPlanned = false;
  const look = () => {
    if (isPlanned) return;
    isPlanned = true;
    requestAnimationFrame(() => { isPlanned = false; markStops(document.body); });
  };
  new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'hidden', 'class'] });
  addEventListener('resize', look);
  document.fonts?.ready.then(look);
}
