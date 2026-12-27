// Adding many residents at once. A list is pasted the way it is; AEON says what it read, and the person corrects that in two
// columns before anybody is added.
import { button, notice } from '../components.mjs';
import { openForm, textField } from '../forms.mjs';
import { openOverlay, runAction, toast } from '../overlay.mjs';
import { fileChoice } from '../text-file.mjs';
import { fill, formatDate, h } from '../ui.mjs';

const LARGEST_FILE = 1_500_000;
const SHOWN = 6; // Lines named one by one. More than that says that the list itself needs another look.
const FIRST_STEPS = 5;
const TEXT = {
  title: '貼上名單', label: '每行一位', next: '下一步：核對',
  help: '寫成「名字：個性」，只有名字也可以。從試算表複製的表格、聊天 AI 整理好的名單，都能直接貼。',
  example: '小滿：膽子小，但很努力\n老周：退休的帳房，花錢前先算一遍\n小雨：愛笑，常常忘東忘西',
  file: '從檔案讀進來', unreadable: '這個檔案讀不出來。請選 1.5 MB 以下的文字檔、CSV 或 JSON，或直接把內容貼上來。',
  guess: '這個檔案是用比較舊的中文格式存的，已經換過來了。請先看一下上面的字對不對，不對就把檔案另存成 UTF-8 再選一次。',
  none: '一位都讀不出來。',
  check: '核對名單', back: '回去改名單', name: '名字', persona: '個性', out: '拿掉', in: '放回', more: '再加一位', batch: '這一批叫什麼', batchHelp: '之後可以整批選出來，例如一起放進世界。',
  read: (count) => `讀到 ${count} 位。看一下名字和個性有沒有分對，可以直接在這裡改。`,
  add: (count) => `加入這 ${count} 位`, nobody: '還沒有人可以加入。請填一位，或回去改名單。',
  line: (line) => `第 ${line} 行`,
  more_lines: (count) => `還有 ${count} 行也讀不懂。`, skipped: (lines, more) => `第 ${lines} 行${more > 0 ? `和另外 ${more} 行` : ''}看起來不是居民，沒有讀進來。`,
  ignored: (names) => `「${names}」沒有地方放，沒有讀進來。`, onlyProfile: '這份名單只收名字、個性和核心，偏好與學過的事沒有放進來。',
  added: (count) => `加入了 ${count} 位居民`, waiting: '他們都在名單裡了，但還沒開始活動：要先給步數，AI 來的時候才能替他們選下一步。',
  start: (count) => `讓這 ${count} 位開始活動`, startHelp: `每位先給 ${FIRST_STEPS} 步，之後隨時可以改。`, later: '先不用', started: (count) => `${count} 位居民開始活動了。AI 連進來就會替他們往下走。`,
};

const unread = ({ line, text, zh }) => h('li', null, `${TEXT.line(line)}「${text}」：${zh}`);

// What did not make it into the two columns, so that nothing is lost without a word.
function leftOut({ problems, skipped, ignored }, isLiving, people) {
  const quiet = [
    skipped.length > 0 && TEXT.skipped(skipped.slice(0, SHOWN).map(({ line }) => line).join('、'), skipped.length - SHOWN),
    ignored.length > 0 && TEXT.ignored(ignored.join('」「')),
    !isLiving && people.some(({ preferences, training }) => preferences || training) && TEXT.onlyProfile,
  ].filter(Boolean);
  return [
    problems.length > 0 && notice({ tone: 'amber', text: h('ul', null, problems.slice(0, SHOWN).map(unread), problems.length > SHOWN && h('li', null, TEXT.more_lines(problems.length - SHOWN))) }),
    quiet.length > 0 && h('p.small.soft', null, quiet.join(' ')),
  ];
}

function extrasOf({ core = {}, preferences = [], training = [] }) {
  const parts = [['角色', core.role], ['在意', core.values], ['底線', core.boundaries]].filter(([, value]) => value).map(([label, value]) => `${label}：${value}`);
  return [...parts, preferences.length && `偏好 ${preferences.length} 條`, training.length && `學過的事 ${training.length} 條`].filter(Boolean).join(' · ');
}

// One person: { node, read } where read() is null once they are taken out.
function personRow(person, onChange) {
  const name = h('input.input', { type: 'text', value: person.name, maxlength: 40, required: true, autocomplete: 'off', 'aria-label': TEXT.name });
  const persona = h('textarea.input', { rows: 1, value: person.persona, maxlength: 2000, 'aria-label': TEXT.persona });
  const said = [person.notes?.length > 0 && h('p.small.people-note', null, person.line && `${TEXT.line(person.line)}：`, person.notes.join('')), extrasOf(person) && h('p.small.soft', null, extrasOf(person))];
  let isIn = true;
  const toggle = button(TEXT.out, { small: true, variant: 'quiet', onclick: (node) => {
    isIn = !isIn;
    for (const field of [name, persona]) field.disabled = !isIn;
    row.classList.toggle('is-out', !isIn);
    fill(node, isIn ? TEXT.out : TEXT.in);
    onChange();
  } });
  const row = h('li.people-row', null, name, persona, toggle, said);
  return { node: row, name, read: () => (isIn ? { ...person, name: name.value.trim(), persona: persona.value.trim() } : null) };
}

const toProfile = (isLiving) => ({ name, persona, core, preferences, training }) => ({ name, persona, core, ...(isLiving && { preferences, training }) });

// add(profiles, batch) stores them. again() goes back to the text.
function checkPeople(found, { isLiving, add, again }) {
  const rows = [];
  const list = h('ul.people-rows');
  const left = () => rows.map(({ read }) => read()).filter(Boolean);
  const count = () => { overlay.node.querySelector('[type=submit]').textContent = TEXT.add(left().length); };
  const append = (person) => {
    const row = personRow(person, () => count());
    rows.push(row);
    list.append(row.node);
    return row;
  };
  found.people.forEach(append);
  const overlay = openForm({
    kind: 'drawer', width: 720, title: TEXT.check, action: TEXT.add(found.people.length),
    fields: [
      h('div.row-wide.people-lead', null, h('p', null, TEXT.read(found.people.length)), button(TEXT.back, { small: true, onclick: () => { overlay.close(); again(); } })),
      leftOut(found, isLiving, found.people),
      h('div', null, h('div.people-row.people-head', { 'aria-hidden': true }, h('span', null, TEXT.name), h('span', null, TEXT.persona)), list),
      h('div', null, button(TEXT.more, { icon: 'add', small: true, onclick: () => { append({ name: '', persona: '' }).name.focus(); count(); } })),
      textField({ name: 'batch', label: TEXT.batch, help: TEXT.batchHelp, max: 60, value: `${formatDate(new Date())} 加入` }),
    ],
    onSubmit: ({ batch }) => {
      const people = left();
      if (!people.length) throw new Error(TEXT.nobody);
      return add(people.map(toProfile(isLiving)), batch);
    },
  });
}

function filePicker(area, next) {
  const input = h('input', { type: 'file', hidden: true, accept: '.txt,.csv,.tsv,.md,.json,text/plain,text/csv,application/json' });
  const message = h('p.field-error', { role: 'alert' });
  const hint = h('p.small.soft', { role: 'status' });
  const choices = fileChoice(input, area, {
    next, limit: LARGEST_FILE, issue: message, hint, unreadable: TEXT.unreadable, describe: (file, guess) => guess && TEXT.guess,
  });
  return h('div.stack', null, h('div.row', null, button(TEXT.file, { icon: 'upload', small: true, onclick: () => input.click() }), input, message, hint), choices);
}

// era: the list they join. add(profiles, batch) stores them.
export function pastePeople(ctx, era, add, text = '') {
  const isLiving = era.kind === 'living';
  const field = textField({ name: 'text', label: TEXT.label, help: TEXT.help, placeholder: TEXT.example, lines: 11, value: text });
  const area = field.querySelector('textarea');
  const overlay = openForm({
    kind: 'drawer', width: 720, title: TEXT.title, action: TEXT.next,
    fields: [field, filePicker(area, () => overlay.node.querySelector('[type="submit"]'))],
    onSubmit: async () => {
      if (area.disabled) throw new Error('請先核對檔案裡的字。');
      const found = await ctx.api.post('/residents/read', { text: area.value, era: era.id });
      if (!found.people.length) throw new Error([TEXT.none, ...found.problems.slice(0, 1).map(({ line, zh }) => `${TEXT.line(line)}：${zh}`)].join(''));
      checkPeople(found, { isLiving, add, again: () => pastePeople(ctx, era, add, area.value) });
    },
  });
}

// Everybody is on the list now. What they need before anything happens is a few steps, so that is offered here.
export function offerStart(ctx, members) {
  const start = async (node) => {
    const done = await runAction(node, () => ctx.api.post('/life', { residents: members.map(({ id }) => id), enabled: true, grant: FIRST_STEPS }));
    if (!done) return;
    overlay.close();
    await ctx.refresh();
    toast(TEXT.started(members.length));
  };
  const overlay = openOverlay({
    title: TEXT.added(members.length), width: 460,
    body: h('div.stack', null, h('p', null, TEXT.waiting), h('p.small.soft', null, TEXT.startHelp)),
    foot: ({ close }) => [button(TEXT.later, { onclick: close }), button(TEXT.start(members.length), { variant: 'primary', onclick: start })],
  });
}
