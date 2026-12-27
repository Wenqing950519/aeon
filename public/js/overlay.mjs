// Things that appear above the page: dialogs, drawers, confirmations and short messages.
import { button, iconButton } from './components.mjs';
import { follow, giveFocusBack, noteFocus } from './focus.mjs';
import { icon, markIcon } from './icons.mjs';
import { spaceId } from './space.mjs';
import { fill, h } from './ui.mjs';

const STAY = 4000;
const EDGE = 8;
let toastArea;

// One sentence after something happened. Only the newest is on screen. tone 'red' stays longer because it needs reading.
export function toast(text, { tone } = {}) {
  toastArea ??= document.body.appendChild(h('div.toasts', { popover: 'manual', role: 'status', 'aria-live': 'polite' }));
  if (toastArea.matches(':popover-open')) toastArea.hidePopover();
  toastArea.showPopover();
  const dismiss = () => node.remove();
  const node = h('div.toast', null, markIcon(tone === 'red' ? 'attention' : 'done'), h('span', null, text));
  fill(toastArea, node);
  setTimeout(dismiss, tone === 'red' ? STAY * 2 : STAY);
}

const TOLD_LATER = `aeon-told-later:${spaceId}`;

// For a command after which nothing on the page is true any more: the page starts over, and says this once it is back.
export function startOver(text) {
  sessionStorage.setItem(TOLD_LATER, text);
  // A fragment here could leave the current document (and its old answers) alive.
  location.replace(`/?space=${encodeURIComponent(spaceId)}`);
}

export function tellWhatWaits() {
  const text = sessionStorage.getItem(TOLD_LATER);
  sessionStorage.removeItem(TOLD_LATER);
  if (text) toast(text);
}

// Where the keyboard goes on: from the same button, or from the page when that one is gone.
function goOnFrom(place) {
  if (document.activeElement === document.body && !giveFocusBack(document.body, place)) document.querySelector('main')?.focus({ preventScroll: true });
}

// Runs a command from a button: blocks a second click, then says what happened. Resolves to the answer, or to null when
// nothing was done: it failed, or the work came back with null, because the person thought better of it on the way.
let pressed = null; // where the focus was when the command began; a button that is blocked loses it
export async function runAction(node, work, { done } = {}) {
  const place = noteFocus(document.body);
  pressed = place;
  node.disabled = true;
  node.setAttribute('aria-busy', 'true');
  try {
    const result = await work();
    if (result === null) return null;
    if (done) toast(done);
    return result ?? {};
  } catch (error) {
    toast(error.message, { tone: 'red' });
    return null;
  } finally {
    node.disabled = false;
    node.removeAttribute('aria-busy');
    pressed = null;
    goOnFrom(place);
  }
}

// kind 'dialog' (centred) or 'drawer' (from the right). body and foot are nodes, or functions that receive { close }.
// It closes by itself when the admin opens another page. After lock(), Esc and a click outside no longer close it;
// use that while something is shown that cannot be shown again.
export function openOverlay({ kind = 'dialog', title, body, foot, width, onClose }) {
  const node = h(`dialog.${kind}`, { 'aria-label': title, style: width ? { '--width': `${width}px` } : {} });
  const gone = new AbortController();
  const place = noteFocus(document.body) ?? pressed;
  let isLocked = false;
  // The browser gives the focus back to the button it came from, unless the page was drawn again meanwhile.
  function leave() {
    if (gone.signal.aborted) return;
    gone.abort();
    node.remove();
    goOnFrom(place);
    onClose?.();
  }
  // The browser tells of it only later. Whatever opens next must find the page as this window leaves it.
  const close = () => { node.close(); leave(); };
  const resolve = (part) => (typeof part === 'function' ? part({ close }) : part);
  const footer = resolve(foot);
  fill(node,
    h('header.overlay-head', null, h('h2', null, title), iconButton('close', '關閉', { onclick: close })),
    h('div.overlay-body', null, resolve(body)),
    footer && h('footer.overlay-foot', null, footer));
  node.addEventListener('pointerdown', (event) => { if (event.target === node && !isLocked) node.close(); });
  node.addEventListener('close', leave);
  addEventListener('hashchange', close, { signal: gone.signal });
  // The browser lets a second Esc through a cancelled `cancel` event, so the key itself is stopped.
  document.addEventListener('keydown', (event) => { if (isLocked && event.key === 'Escape') event.preventDefault(); }, { capture: true, signal: gone.signal });
  document.body.append(node);
  node.showModal();
  return { node, close, lock: () => { isLocked = true; } };
}

export const openDrawer = (options) => openOverlay({ ...options, kind: 'drawer' });

// Nothing of the page can be seen, marked, found or printed, not even in the text of a saved PDF.
export const hidePage = (isHidden) => document.body.classList.toggle('is-hidden', isHidden);

// Hides the whole page, with everything that is open on it, until close(). Nobody else can close it: the back gesture of
// a phone closes a window without any key, and then this one opens again.
export function coverPage(title, content) {
  const node = h('dialog.cover', { 'aria-label': title }, content);
  const gone = new AbortController();
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') event.preventDefault(); }, { capture: true, signal: gone.signal });
  node.addEventListener('close', () => node.showModal(), { signal: gone.signal });
  hidePage(true);
  document.body.append(node);
  node.showModal();
  return function close() {
    gone.abort();
    hidePage(false);
    node.close();
    node.remove();
  };
}

// The page may be drawn again while the menu is open. Its new button then says that the menu is open, gets the keyboard
// back and is the one a command blocks. A menu whose button is gone, here or with the whole page, closes.
function openMenu(anchor, label, items) {
  const menu = h('div.menu', { popover: 'auto', role: 'menu', 'aria-label': label });
  let owner = anchor;
  const say = (isOpen) => owner?.setAttribute('aria-expanded', String(isOpen));
  const close = () => menu.hidePopover();
  const leave = follow(anchor, (next) => {
    owner = next;
    if (owner) say(true);
    else close();
  });
  const goBack = () => (owner?.isConnected ? owner : document.querySelector('main'))?.focus({ preventScroll: true });
  const pick = (run) => () => {
    close();
    goBack();
    run(owner);
  };
  fill(menu, items.filter(Boolean).map(({ label, icon: name, run }) => h('button', { type: 'button', role: 'menuitem', onclick: pick(run) }, icon(name), label)));
  menu.addEventListener('keydown', (event) => {
    const choices = [...menu.children];
    const now = choices.indexOf(document.activeElement);
    const next = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    choices.at(next % choices.length).focus();
  });
  menu.addEventListener('toggle', ({ newState }) => {
    if (newState !== 'closed') return;
    leave();
    say(false);
    menu.remove();
    if (document.activeElement === document.body) goBack();
  });
  document.body.append(menu);
  say(true);
  menu.showPopover();
  // Under the button and in line with its right edge, unless that would leave the window.
  const box = anchor.getBoundingClientRect();
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(EDGE, Math.min(box.right, innerWidth - EDGE) - width)}px`;
  menu.style.top = `${box.bottom + 4 + height > innerHeight ? Math.max(EDGE, box.top - 4 - height) : box.bottom + 4}px`;
  menu.children[0].focus();
}

// A button that opens a short menu. The menu lives outside the live regions, so a refresh does not close it.
// items: [{ label, icon, run: (button) => {} }], or a function that returns them. False entries are left out.
export function menuButton(label, items, options) {
  const node = button(label, { ...options, onclick: () => openMenu(node, label, typeof items === 'function' ? items() : items) });
  node.setAttribute('aria-haspopup', 'menu');
  node.setAttribute('aria-expanded', 'false');
  return node;
}

// Ask before something that is hard to take back. Resolves true only when the admin presses the named action.
// text: one paragraph, or a list of them.
export function confirmAction({ title, text, action, danger = false }) {
  return new Promise((resolve) => {
    let agreed = false;
    openOverlay({
      title,
      body: h('div.stack', null, [text].flat().filter(Boolean).map((part) => h('p.soft', null, part))),
      width: 420,
      foot: ({ close }) => [
        button('取消', { onclick: close }),
        button(action, { variant: danger ? 'danger' : 'primary', onclick: () => { agreed = true; close(); } }),
      ],
      onClose: () => resolve(agreed),
    });
  });
}
