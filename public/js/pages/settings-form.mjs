// The settings a person decides for all of AEON, in the groups they belong to, each with what it changes.
import { button } from '../components.mjs';
import { numberField, readForm, speakPlainly, switchField, textField } from '../forms.mjs';
import { fill, h } from '../ui.mjs';
import { SETTING } from '../words.mjs';

const TEXT = {
  save: '儲存設定', saved: '設定存好了。', unsaved: (count) => `改了 ${count} 項，還沒儲存。`,
  name: '紀元的名稱', nameAbout: '左上角、瀏覽器分頁和給 AI 的說明都用這個名稱。',
  time: '給 AI 的時間',
  trouble: '出現嚴重警示時', troubleAbout: '嚴重警示表示 AI 可能出錯，或有人想操縱它。', rules: '看有哪些',
  memory: '居民的記憶',
  worlds: '新的世界',
  help: {
    lease_minutes: '時間到還沒交，就換別的 AI 來做。做得慢的 AI 常常來不及，就調長一點。',
    key_days: '到期後 AI 就連不上，要再建立一條。已經建立的連線不會變。',
    pause_on_critical: '等你看過再繼續。關掉的話只會通知你，世界照常進行。',
    auto_pause_minutes: '所有 AI 都會停下來，處理完警示再按恢復。',
    memory_limit: 'AI 做事時會帶著居民全部的記憶，太多反而抓不到重點。滿了要先拿掉或整理幾條，才能再加。調低不會刪掉已經記住的。',
    default_guidelines: '守則是你寫給所有居民看的提醒。開新世界時會先填好這段，當時還能改。已經開始的世界不會變。',
  },
};

// The same limits the server checks.
const NUMBERS = { lease_minutes: [1, 240], auto_pause_minutes: [1, 1440], memory_limit: [5, 200], key_days: [1, 365] };

const group = (title, about, ...fields) => h('section.settings-group', { 'aria-label': title },
  h('div', null, h('h2', null, title), about && h('p.small.soft', null, about)), h('div.form', null, fields));

export function settingsForm(ctx, settings) {
  const about = (name) => ({ name, label: SETTING[name], help: TEXT.help[name], value: settings[name] });
  const number = (name) => numberField({ ...about(name), min: NUMBERS[name][0], max: NUMBERS[name][1] });
  const pair = (...fields) => h('div.settings-pair', null, fields);
  const state = h('p.small.soft', { 'aria-live': 'polite' });
  const save = button(TEXT.save, { variant: 'primary', type: 'submit' });
  const form = h('form.settings-form', null,
    h('div.scroll', { 'data-scroll': 'settings' },
      group(TEXT.name, TEXT.nameAbout, pair(textField({ ...about('name'), max: 40 }), textField({ ...about('name_en'), max: 40 }))),
      group(TEXT.time, null, pair(number('lease_minutes'), number('key_days'))),
      group(TEXT.trouble, [TEXT.troubleAbout, h('a.link', { href: '#/alerts?tab=rules' }, TEXT.rules)], switchField({ ...about('pause_on_critical'), checked: settings.pause_on_critical }), number('auto_pause_minutes')),
      group(TEXT.memory, null, number('memory_limit')),
      group(TEXT.worlds, null, textField({ ...about('default_guidelines'), max: 1000, lines: 3 }))),
    h('footer.settings-save', null, state, save));
  let stored = settings;
  const tellUnsaved = () => {
    const changed = Object.entries(readForm(form)).filter(([name, value]) => value !== stored[name]).length;
    fill(state, changed > 0 && TEXT.unsaved(changed));
  };
  speakPlainly(form);
  form.addEventListener('input', tellUnsaved);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const answer = await ctx.act(save, () => ctx.api.post('/aeon/settings', readForm(form)), { done: TEXT.saved });
    if (answer) stored = answer.settings;
    tellUnsaved();
  });
  return form;
}
