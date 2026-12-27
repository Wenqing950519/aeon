// The screen in front of the dashboard on a public address: 第一次設定 once, 登入 after that.
// What is typed goes to the server and nowhere else.
import { api } from './api.mjs';
import { officialLogo } from './brand.mjs';
import { button } from './components.mjs';
import { passwordField, sendWith, textField } from './forms.mjs';
import { accountField, newPasswordFields, readNewPassword } from './session.mjs';
import { h } from './ui.mjs';

const TEXT = {
  setup: {
    title: '第一次設定', intro: '設定一個密碼，之後用它登入。', action: '設定密碼並登入',
    code: '設定碼', codeHelp: '向架設這個紀元的人要，只能用一次。如果架設的人就是你，它在紀元資料夾裡的 .local/deploy/setup-code.txt。',
  },
  login: { title: '登入', password: '密碼', action: '登入', back: '要重新登入才能繼續。登入後會回到剛才的畫面，寫到一半的內容還在。' },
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

// onDone runs once the server has let the admin in. isBack: the page behind it is waiting. Returns { node, title, focus }.
export function signInScreen({ setup_needed: isFirst }, onDone, { isBack = false } = {}) {
  const kind = isFirst ? 'setup' : 'login';
  const { title, intro = isBack && TEXT.login.back, action } = TEXT[kind];
  const { fields, send } = SCREENS[kind];
  const problem = h('p.field-error', { role: 'alert' });
  const go = button(action, { variant: 'primary', type: 'submit' });
  const form = h('form.form', { method: 'post' }, accountField(), fields(), problem, go);
  sendWith(form, {
    problem, button: go,
    work: async (values) => {
      await send(values);
      onDone();
    },
    onProblem({ code }) {
      if (OTHER_SCREEN.includes(code)) location.reload();
      else if (kind === 'login') form.elements.password.select();
    },
  });
  const node = h('main.sign-in', null, h('div.sign-in-box', null,
    h('div.sign-in-logo', null, officialLogo()),
    h('h1', null, title), intro && h('p.soft', null, intro), form));
  return { node, title, focus: () => form.querySelector('.input').focus() };
}
