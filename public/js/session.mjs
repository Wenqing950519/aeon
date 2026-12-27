// Who is at the dashboard. On the admin's own computer nobody signs in; on a public address the admin does.
import { api } from './api.mjs';
import { FieldError, passwordField } from './forms.mjs';
import { h } from './ui.mjs';

const TEXT = {
  account: '管理員',
  next: '新的密碼', nextHelp: '12 到 200 個字。', again: '再輸入一次新的密碼',
  different: '兩次輸入的新密碼不一樣，請再輸入一次。',
};
const SHORTEST = 12;
const OPEN = { mode: 'local', setup_needed: false, signed_in: true };

let session = OPEN;

// A server that cannot be reached, or that knows no sign-in, is left to the dashboard itself to deal with.
export async function readSession() {
  try {
    session = await api.get('/admin/session');
  } catch (error) {
    if (!error.code) throw error;
    session = OPEN;
  }
  return session;
}

export const usesSignIn = () => session.mode === 'public';

// Asked again while the sign-in is in front. Without an answer nobody is let in.
export const isSignedIn = () => api.get('/admin/session').then(({ signed_in: isIn }) => isIn, () => false);

// Whoever signs out leaves nothing that a page has read on the screen or in memory, in the other tabs either.
let tabs = null;
export function leaveWithOtherTabs() {
  tabs = new BroadcastChannel('aeon-signed-out');
  tabs.addEventListener('message', () => location.reload());
}

export function leaveEveryTab() {
  tabs.postMessage(true);
  location.reload();
}

// Password managers file a password under a name, so every password form carries one that is not on screen.
export const accountField = () => h('input.sr-only', { type: 'text', autocomplete: 'username', value: TEXT.account, readonly: true, tabindex: -1, 'aria-hidden': 'true' });

export const newPasswordFields = () => [
  passwordField({ name: 'next', label: TEXT.next, help: TEXT.nextHelp, autocomplete: 'new-password', min: SHORTEST }),
  passwordField({ name: 'again', label: TEXT.again, autocomplete: 'new-password', min: SHORTEST }),
];

export function readNewPassword({ next, again }) {
  if (next !== again) throw new FieldError('again', TEXT.different);
  return next;
}
