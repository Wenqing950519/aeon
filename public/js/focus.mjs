// Drawing a part of the page again replaces its buttons. These find the one that had the focus, so that somebody who
// works with the keyboard goes on from the same place, and the one whose menu is open. Better no focus than one on the
// wrong button: Enter would then do something to somebody else.
import { markStops } from './stops.mjs';

const CONTROLS = 'a[href], button, input, select, textarea, [tabindex="0"]';

const nameOf = (node) => node.getAttribute('aria-label') ?? node.labels?.[0]?.textContent ?? node.textContent;
const marked = (root, key) => root.querySelector(`[data-focus="${CSS.escape(key)}"]`);
const alike = (root, { tag, name }) => [...root.querySelectorAll(tag)].filter((node) => nameOf(node) === name);

// root: where to look for it later. Null when it is not in there.
function notePlace(root, node) {
  if (!node || node === root || node === document.body || !root.contains(node)) return null;
  const line = node.parentElement.closest('[data-focus]');
  const isInLine = line !== null && line !== root && root.contains(line);
  const place = { node, key: node.dataset.focus, line: isInLine ? line.dataset.focus : null, tag: node.localName, name: nameOf(node) };
  const same = alike(isInLine ? line : root, place);
  return { ...place, isStop: node.dataset.stop !== undefined, index: same.indexOf(node), count: same.length, isOnly: root.querySelectorAll(CONTROLS).length === 1 };
}

// The same for what has the focus.
export const noteFocus = (root) => notePlace(root, document.activeElement);

// Something marked data-focus is found by that. Anything else by what it says, within its own line of a list. A button
// that was alone and is alone again, such as a switch with two names, is the same one.
function find(root, place) {
  if (place.node.isConnected) return place.node;
  if (place.isStop) markStops(root); // a part that only stops the Tab key while it scrolls has to be measured first
  const controls = place.isOnly ? root.querySelectorAll(CONTROLS) : [];
  if (controls.length === 1) return controls[0];
  if (place.key) return marked(root, place.key);
  const around = place.line ? marked(root, place.line) : root;
  const same = around ? alike(around, place) : [];
  return same.length === place.count ? same[place.index] : null;
}

// True when the focus is back where it was, or on what took its place.
export function giveFocusBack(root, place) {
  const again = place && find(root, place);
  again?.focus({ preventScroll: true });
  return Boolean(again) && document.activeElement === again;
}

// What has something open beside the page: the button of a menu, the mark of a chart that a bubble explains.
const followed = new Set();

// onMove(node) hears which one took the place of this one, or null when there is none any more. Returns how to stop.
export function follow(node, onMove) {
  const one = { node, onMove };
  followed.add(one);
  return () => followed.delete(one);
}

// Notes everything inside root that has to be found again. Call what it returns once the content has been replaced.
export function keepPlaces(root) {
  const focus = noteFocus(root);
  const owners = [...followed].map((one) => ({ one, place: notePlace(root, one.node) })).filter(({ place }) => place);
  return function findAgain() {
    for (const { one, place } of owners) {
      one.node = find(root, place);
      one.onMove(one.node);
    }
    giveFocusBack(root, focus);
  };
}

// Another page has taken the place of this one, and nothing on it stands for what was there before.
export function letGo() {
  for (const one of [...followed]) one.onMove(null);
}
