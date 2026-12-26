// Things that appear above the page: dialogs, drawers, confirmations and short messages.
import { button, iconButton } from './components.mjs';
import { icon, markIcon } from './icons.mjs';
import { fill, h } from './ui.mjs';

const STAY = 4000;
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

// Runs a command from a button: blocks a second click, then says what happened. Resolves to the answer, or null when it failed.
export async function runAction(node, work, { done } = {}) {
  node.disabled = true;
  node.setAttribute('aria-busy', 'true');
  try {
    const result = await work();
    if (done) toast(done);
    return result ?? {};
  } catch (error) {
    toast(error.message, { tone: 'red' });
    return null;
  } finally {
    node.disabled = false;
    node.removeAttribute('aria-busy');
  }
}

// kind 'dialog' (centred) or 'drawer' (from the right). body and foot are nodes, or functions that receive { close }.
// It closes by itself when the admin opens another page. After lock(), Esc and a click outside no longer close it;
// use that while something is shown that cannot be shown again.
export function openOverlay({ kind = 'dialog', title, body, foot, width, onClose }) {
  const node = h(`dialog.${kind}`, { 'aria-label': title, style: width ? { '--width': `${width}px` } : {} });
  const gone = new AbortController();
  let isLocked = false;
  const close = () => node.close();
  const resolve = (part) => (typeof part === 'function' ? part({ close }) : part);
  const footer = resolve(foot);
  fill(node,
    h('header.overlay-head', null, h('h2', null, title), iconButton('close', '關閉', { onclick: close })),
    h('div.overlay-body', null, resolve(body)),
    footer && h('footer.overlay-foot', null, footer));
  node.addEventListener('pointerdown', (event) => { if (event.target === node && !isLocked) close(); });
  node.addEventListener('close', () => { gone.abort(); node.remove(); onClose?.(); });
  addEventListener('hashchange', close, { signal: gone.signal });
  // The browser lets a second Esc through a cancelled `cancel` event, so the key itself is stopped.
  document.addEventListener('keydown', (event) => { if (isLocked && event.key === 'Escape') event.preventDefault(); }, { capture: true, signal: gone.signal });
  document.body.append(node);
  node.showModal();
  return { node, close, lock: () => { isLocked = true; } };
}

export const openDrawer = (options) => openOverlay({ ...options, kind: 'drawer' });

// A short menu under a button. It lives outside the live regions, so a refresh does not close it.
// items: [{ label, icon, run: (anchor) => {} }]; false entries are left out.
export function openMenu(anchor, items) {
  const menu = h('div.menu', { popover: 'auto', role: 'menu' });
  const pick = (run) => () => { menu.hidePopover(); run(anchor); };
  fill(menu, items.filter(Boolean).map(({ label, icon: name, run }) => h('button', { type: 'button', role: 'menuitem', onclick: pick(run) }, icon(name), label)));
  menu.addEventListener('toggle', ({ newState }) => { if (newState === 'closed') menu.remove(); });
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  menu.style.top = `${box.bottom + 4}px`;
  menu.style.right = `${innerWidth - box.right}px`;
  menu.showPopover();
  menu.firstChild.focus();
}

// Ask before something that is hard to take back. Resolves true only when the admin presses the named action.
export function confirmAction({ title, text, action, danger = false }) {
  return new Promise((resolve) => {
    let agreed = false;
    openOverlay({
      title,
      body: h('p.soft', null, text),
      width: 420,
      foot: ({ close }) => [
        button('取消', { onclick: close }),
        button(action, { variant: danger ? 'danger' : 'primary', onclick: () => { agreed = true; close(); } }),
      ],
      onClose: () => resolve(agreed),
    });
  });
}
