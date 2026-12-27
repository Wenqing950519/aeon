// 設定: what a person decides, backups, signing in, and the sample data.
import { button, pageFrame, panel } from '../components.mjs';
import { openForm, passwordField } from '../forms.mjs';
import { runAction } from '../overlay.mjs';
import { accountField, leaveEveryTab, newPasswordFields, readNewPassword, usesSignIn } from '../session.mjs';
import { h } from '../ui.mjs';
import { backupBlock } from './settings-backup.mjs';
import { demoBlock } from './settings-demo.mjs';
import { settingsForm } from './settings-form.mjs';

const TEXT = {
  title: '設定',
  demo: '示範資料',
  backup: '備份',
  signIn: '登入',
  signOutText: '登出後，每一台登入過的裝置都要重新輸入密碼。AI 的連線不受影響。',
  signOut: '登出',
  password: '換密碼', passwordText: '換好之後，其他裝置要用新的密碼重新登入，這台不用。AI 的連線不受影響。',
  forgotten: '忘記現在的密碼時，請找架設紀元的人，做法寫在部署說明。',
  current: '現在的密碼',
  passwordChanged: '密碼換好了。',
  more: '說明',
  manual: '使用說明',
  manualText: '從第一次打開到日常操作，照著做就能用',
  glossary: '名詞表',
  glossaryText: '畫面上每個詞的意思，以及工程師怎麼稱呼它',
  connect: '連線方式',
  connectText: '把 AI 接上紀元的步驟',
};

// ---- Sign-in, only on a public address ----

async function signOut(ctx, node) {
  if (await runAction(node, () => ctx.api.post('/admin/logout'))) leaveEveryTab();
}

const changePassword = (ctx) => openForm({
  title: TEXT.password, action: TEXT.password, done: TEXT.passwordChanged, width: 440,
  fields: [h('p.soft', null, TEXT.passwordText), accountField(), passwordField({ name: 'current', label: TEXT.current, help: TEXT.forgotten, autocomplete: 'current-password' }), newPasswordFields()],
  onSubmit: (values) => ctx.api.post('/admin/password', { current: values.current, next: readNewPassword(values) }),
});

const signInBlock = (ctx) => h('div.settings-block', null,
  h('p.soft.small', null, TEXT.signOutText),
  h('div.row', null, button(TEXT.signOut, { onclick: (node) => signOut(ctx, node) }), button(TEXT.password, { onclick: () => changePassword(ctx) })));

// ---- Page ----

const guide = (href, title, text) => h('p.row.small', null, h('a.link', { href }, title), h('span.quiet', null, text));

async function render(ctx) {
  const { settings } = await ctx.api.get('/aeon/settings', { signal: ctx.signal });
  return pageFrame({
    title: TEXT.title,
    body: h('div.settings', null,
      settingsForm(ctx, settings),
      h('div.settings-side.scroll', null,
        panel({ title: TEXT.backup, body: backupBlock(ctx) }),
        usesSignIn() && panel({ title: TEXT.signIn, body: signInBlock(ctx) }),
        panel({ title: TEXT.demo, body: demoBlock(ctx) }),
        panel({ title: TEXT.more, body: h('div.settings-block', null, guide('#/guide', TEXT.manual, TEXT.manualText), guide('#/glossary', TEXT.glossary, TEXT.glossaryText), guide('#/connect', TEXT.connect, TEXT.connectText)) }))),
  });
}

export default {
  id: 'settings',
  route: '/settings',
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'settings' },
  styles: 'admin',
  render,
};
