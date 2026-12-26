// The screen in front of the dashboard on a public address: 第一次設定 once, 登入 after that.
// What is typed goes to the server and nowhere else.
import { api } from './api.mjs';
import { officialLogo } from './brand.mjs';
import { button } from './components.mjs';
import { passwordField, readForm, textField } from './forms.mjs';
import { accountField, newPasswordFields, readNewPassword } from './session.mjs';
import { fill, h } from './ui.mjs';

const TEXT = {
  setup: {
    title: '第一次設定', intro: '設定一個密碼，之後用它登入。', action: '設定密碼並登入',
    code: '設定碼', codeHelp: '在你部署時電腦上產生的檔案裡。只能用一次。',
  },
  login: { title: '登入', password: '密碼', action: '登入' },
};

// The setup was finished, or taken back, somewhere else: the other screen is the right one now.
const OTHER_SCREEN = ['setup_done', 'setup_needed'];

const SCREENS = {
  setup: {
    fields: () => [textField({ name: 'code', label: TEXT.setup.code, help: TEXT.setup.codeHelp }), newPasswordFields()],
    send: (values) => api.post('/admin/setup', { code: values.code, password: readNewPassword(values) }),
  },
  login: {
    fields: () => [passwordField({ name: 'password', label: TEXT.login.password, autocomplete: 'current-password' })],
    send: ({ password }) => api.post('/admin/login', { password }),
  },
};

// onDone runs once the server has let the admin in. Returns { node, title, focus }.
export function signInScreen({ setup_needed: isFirst }, onDone) {
  const kind = isFirst ? 'setup' : 'login';
  const { title, intro, action } = TEXT[kind];
  const { fields, send } = SCREENS[kind];
  const problem = h('p.field-error', { role: 'alert' });
  const go = button(action, { variant: 'primary', type: 'submit' });
  const form = h('form.form', { method: 'post' }, accountField(), fields(), problem, go);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    go.disabled = true;
    fill(problem);
    try {
      await send(readForm(form));
      onDone();
    } catch (error) {
      if (OTHER_SCREEN.includes(error.code)) {
        location.reload();
        return;
      }
      fill(problem, error.message);
      go.disabled = false;
      if (kind === 'login') form.elements.password.select();
    }
  });
  const node = h('main.sign-in', null, h('div.sign-in-box', null,
    h('div.sign-in-logo', null, officialLogo()),
    h('h1', null, title), intro && h('p.soft', null, intro), form));
  return { node, title, focus: () => form.querySelector('.input').focus() };
}
