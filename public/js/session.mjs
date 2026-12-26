// Who is at the dashboard. On the admin's own computer nobody signs in; on a public address the admin does.
import { api } from './api.mjs';
import { passwordField } from './forms.mjs';
import { h } from './ui.mjs';

const TEXT = {
  account: '管理員',
  next: '新的密碼', nextHelp: '至少 12 個字。', again: '再輸入一次新的密碼',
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

// Password managers file a password under a name, so every password form carries one that is not on screen.
export const accountField = () => h('input.sr-only', { type: 'text', autocomplete: 'username', value: TEXT.account, readonly: true, tabindex: -1, 'aria-hidden': 'true' });

export const newPasswordFields = () => [
  passwordField({ name: 'next', label: TEXT.next, help: TEXT.nextHelp, autocomplete: 'new-password', min: SHORTEST }),
  passwordField({ name: 'again', label: TEXT.again, autocomplete: 'new-password', min: SHORTEST }),
];

export function readNewPassword({ next, again }) {
  if (next !== again) throw new Error(TEXT.different);
  return next;
}
