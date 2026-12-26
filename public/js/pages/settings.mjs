// 設定: AEON's name, its limits, demo data and backups.
import { button, pageFrame, panel } from '../components.mjs';
import { saveFile } from '../files.mjs';
import { numberField, openForm, passwordField, readForm, switchField, textField } from '../forms.mjs';
import { confirmAction, runAction, toast } from '../overlay.mjs';
import { accountField, newPasswordFields, readNewPassword, usesSignIn } from '../session.mjs';
import { formatDate, h } from '../ui.mjs';
import { showRecordCheck } from './record-check.mjs';

const TEXT = {
  title: '設定',
  basics: '名稱與時間限制',
  save: '儲存設定',
  saved: '設定存好了。',
  fields: {
    name: { label: '中文名稱' },
    name_en: { label: '英文名稱' },
    lease_minutes: { label: '任務保留幾分鐘', help: '超過還沒交，就讓給別人。' },
    auto_pause_minutes: { label: '嚴重警示等幾分鐘', help: '超過沒處理，整個紀元自動暫停。' },
    memory_limit: { label: '每位居民最多幾條記憶', help: '滿了要先整理，才能再加。' },
    key_days: { label: '新鑰匙能用幾天', help: '到期後要重新發一把。' },
    pause_on_critical: { label: '出現嚴重警示時，自動暫停那個世界' },
    default_guidelines: { label: '新世界的守則', help: '開新世界時會先填這段，每個世界都能再改。' },
  },
  demo: '示範資料',
  demoOn: '紀元裡有示範的居民和世界，都由示範代打跑出來，不是 AI。',
  demoOff: '載入幾位示範居民和三個世界，先看看紀元怎麼運作。',
  seed: '載入示範資料',
  seeded: '示範資料載入好了。',
  clear: '清除示範資料',
  clearTitle: '要清除示範資料嗎？',
  clearText: '只會刪除示範的居民、世界和它們的紀錄，你自己建立的都會留著。刪除後不能復原。',
  cleared: '示範資料清除了。',
  kept: (names) => `示範資料清除了。${names}參加了你開的世界，所以留著。`,
  backup: '備份',
  backupText: '把居民、記憶、世界和活動紀錄存成一個檔案。鑰匙不會放進備份。',
  export: '匯出全部資料',
  exported: '備份檔下載好了。',
  file: (name, date) => `${name}-備份-${date}.json`,
  import: '匯入備份',
  importTitle: '要用這份備份取代現在的資料嗎？',
  importText: (at, residents, worlds) => `這份備份是 ${at} 匯出的，有 ${residents} 位居民、${worlds} 個世界。匯入後，現在的資料會全部被取代，不能復原。鑰匙不在備份裡，現有的鑰匙也會失效，要重新發給每個 AI。`,
  importAction: '取代現在的資料',
  notBackup: '這個檔案不是紀元的備份。請選「匯出全部資料」下載的檔案。',
  check: '檢查一份紀錄檔',
  checkText: '選一份之前從世界頁匯出的紀錄檔，看它有沒有被改過。只檢查，不會改動紀元的資料。',
  notRecord: '這個檔案不是紀錄檔。請選世界頁「匯出紀錄檔」下載的檔案。',
  signIn: '登入',
  signOutText: '登出後，每一台登入過的裝置都要重新輸入密碼。',
  signOut: '登出',
  password: '換密碼',
  current: '現在的密碼',
  passwordChanged: '密碼換好了，其他裝置要重新登入。',
  more: '說明',
  manual: '使用說明',
  manualText: '從第一次打開到日常操作，照著做就能用',
  glossary: '名詞表',
  glossaryText: '畫面上每個詞的意思，以及工程師怎麼稱呼它',
  connect: '連線方式',
  connectText: '把 AI 接上紀元的步驟',
};

// The same limits the server checks.
const NUMBERS = { lease_minutes: [1, 240], auto_pause_minutes: [1, 1440], memory_limit: [5, 200], key_days: [1, 365] };

// ---- Name and limits ----

function basicsForm(ctx, settings) {
  const words = TEXT.fields;
  const text = (name, options) => textField({ name, ...words[name], value: settings[name], ...options });
  const save = button(TEXT.save, { variant: 'primary', type: 'submit' });
  const form = h('form.form', null,
    h('div.settings-pair', null, text('name', { max: 40 }), text('name_en', { max: 40 })),
    h('div.settings-pair', null, Object.entries(NUMBERS).map(([name, [min, max]]) => numberField({ name, ...words[name], value: settings[name], min, max }))),
    switchField({ name: 'pause_on_critical', ...words.pause_on_critical, checked: settings.pause_on_critical }),
    text('default_guidelines', { max: 1000, lines: 2 }),
    h('div', null, save));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    ctx.act(save, () => ctx.api.post('/aeon/settings', readForm(form)), { done: TEXT.saved });
  });
  return panel({ title: TEXT.basics, scroll: true, body: form });
}

// ---- Demo data ----

async function clearDemo(ctx, node) {
  if (!await confirmAction({ title: TEXT.clearTitle, text: TEXT.clearText, action: TEXT.clear, danger: true })) return;
  const result = await ctx.act(node, () => ctx.api.post('/aeon/clear-demo'));
  if (result) toast(result.kept.length ? TEXT.kept(result.kept.map(({ name }) => name).join('、')) : TEXT.cleared);
}

const demoBlock = (ctx) => ctx.live({
  selector: 'div.settings-block',
  load: async () => ({ loaded: (await ctx.readOverview()).has_demo }),
  draw: ({ loaded }) => [
    h('p.soft.small', null, loaded ? TEXT.demoOn : TEXT.demoOff),
    loaded
      ? button(TEXT.clear, { onclick: (node) => clearDemo(ctx, node) })
      : button(TEXT.seed, { onclick: (node) => ctx.act(node, () => ctx.api.post('/aeon/seed-demo'), { done: TEXT.seeded }) }),
  ],
});

// ---- Backup ----

const exportAll = (ctx, node) => ctx.act(node, async () => {
  const backup = await ctx.api.get('/aeon/export');
  saveFile(TEXT.file(ctx.overview?.aeon.name ?? '', new Date(backup.exported_at).toLocaleDateString('sv')), backup);
}, { done: TEXT.exported });

// null when the file holds anything else.
async function readJson(file, isWanted) {
  try {
    const content = JSON.parse(await file.text());
    return isWanted(content) ? content : null;
  } catch {
    return null;
  }
}

const isBackup = (content) => content?.tables?.residents && content.tables.worlds;
const isRecord = (content) => Array.isArray(content?.events);

// A button that opens the file picker and hands over the file that was picked.
function fileButton(label, { icon, onpick }) {
  const input = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': label,
    onchange: () => {
      const [file] = input.files;
      input.value = '';
      if (file) onpick(file, open);
    },
  });
  const open = button(label, { icon, onclick: () => input.click() });
  return [open, input];
}

async function importAll(ctx, file, node) {
  const backup = await readJson(file, isBackup);
  if (!backup) {
    toast(TEXT.notBackup, { tone: 'red' });
    return;
  }
  const { exported_at: at, tables: { residents, worlds } } = backup;
  if (!await confirmAction({ title: TEXT.importTitle, text: TEXT.importText(formatDate(at), residents.length, worlds.length), action: TEXT.importAction, danger: true })) return;
  const done = await ctx.act(node, () => ctx.api.post('/aeon/import', { backup, replace: true }));
  // Everything already read into memory belongs to the replaced data, so start over.
  if (done) location.replace('/');
}

async function checkFile(ctx, file, node) {
  const record = await readJson(file, isRecord);
  if (!record) {
    toast(TEXT.notRecord, { tone: 'red' });
    return;
  }
  const result = await ctx.act(node, () => ctx.api.post('/verify', record));
  if (result) showRecordCheck(result, { title: TEXT.check, about: file.name });
}

function backupBlock(ctx) {
  return h('div.settings-block', null,
    h('p.soft.small', null, TEXT.backupText),
    h('div.row', null, button(TEXT.export, { icon: 'download', onclick: (node) => exportAll(ctx, node) }), fileButton(TEXT.import, { icon: 'upload', onpick: (file, node) => importAll(ctx, file, node) })),
    h('p.soft.small', null, TEXT.checkText),
    fileButton(TEXT.check, { icon: 'search', onpick: (file, node) => checkFile(ctx, file, node) }));
}

// ---- Sign-in, only on a public address ----

async function signOut(ctx, node) {
  // Nothing the page has read may stay on screen or in memory.
  if (await runAction(node, () => ctx.api.post('/admin/logout'))) location.reload();
}

const changePassword = (ctx) => openForm({
  title: TEXT.password, action: TEXT.password, done: TEXT.passwordChanged, width: 440,
  fields: [accountField(), passwordField({ name: 'current', label: TEXT.current, autocomplete: 'current-password' }), newPasswordFields()],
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
      basicsForm(ctx, settings),
      h('div.settings-side.scroll', null,
        usesSignIn() && panel({ title: TEXT.signIn, body: signInBlock(ctx) }),
        panel({ title: TEXT.demo, body: demoBlock(ctx) }),
        panel({ title: TEXT.backup, body: backupBlock(ctx) }),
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
