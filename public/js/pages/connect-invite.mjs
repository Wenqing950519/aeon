// 讓 AI 連進來: one form that says what an AI may do, and then the window with the text to paste.
import { isOwnComputer } from '../address.mjs';
import { button, notice, person } from '../components.mjs';
import { numberField, openForm, pickField, readForm, selectField, switchField, textField } from '../forms.mjs';
import { runAction } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { fill, h } from '../ui.mjs';
import { KEY_SCOPE } from '../words.mjs';
import { openWay, showWayIn } from './connect-recipes.mjs';
import { audienceOf, isOver, MOST_STARTED, sayBack, toRequest } from './connect-words.mjs';
import { lifeSelection } from './life-controls.mjs';

const TEXT = {
  title: '讓 AI 連進來',
  create: '建立連線',
  local: '紀元只在這台電腦上，所以 AI 工具也要裝在這台電腦。只能聊天的 AI 連不進來，請用貼的。',
  chat: '只能聊天的 AI 連不進來，請用貼的。',
  how: '看怎麼貼',
  what: '要它做什麼',
  about: {
    all: '替世界裡的居民做決定，也做你交辦的事。',
    life: '替居民選他想做的事，例如去看街區的公告。',
    world: '只替那個世界的居民做決定，看不到別的世界。',
    assignment: '例如寫一份報告，或整理居民的記憶。',
    resident: '每次都由它扮演同一位居民。',
    host: '決定自由世界每一回合發生了什麼。',
  },
  missing: { world: '還沒有世界，先開一個才能選。', resident: '還沒有居民，先加一位才能選。', life: '還沒有居民，先加一位才能選。', host: '還沒有自由世界，先開一個才能選。' },
  world: '哪一個世界', pickWorld: '請選一個世界',
  resident: '哪一位居民', pickResident: '請選一位居民',
  person: '陪誰', everyone: '所有居民輪流', started: (count) => `已經開始活動的 ${count} 位輪流`, group: '自己挑幾位', pick: '挑哪幾位',
  steps: ['最多選幾次', '選一次算 1 步，選滿就停。'],
  first: ['先給幾步', '用完就停。想一直陪下去，再到居民的「活動設定」打開「不限步數」。'],
  more: '更多設定',
  endless: '不限次數', endlessHelp: '只要居民還有步數，它就可以一直陪，直到你收回這條連線。',
  web: '也可以讀網頁', webHelp: '只限你在居民的「活動設定」裡填的那幾個網址。',
  name: '這條連線叫什麼', nameHelp: '每個 AI 各用一條，收回時才不會影響別的。', own: '我的 AI',
  days: '幾天後失效',
  tooMany: `請挑 1 到 ${MOST_STARTED} 位居民。`,
};
const STEPS = 5;
const FEW = 12; // Up to here everybody fits in a plain list.

async function loadChoices(api) {
  const [{ worlds }, { residents }, { settings }, { keys }] = await Promise.all(['/worlds/names', isResearch ? '/residents/names' : '/life', '/aeon/settings', '/keys'].map((path) => api.get(path)));
  const people = isResearch ? residents.filter(({ status }) => status === 'active').map(({ id, name }) => ({ resident_id: id, name })) : residents;
  const taken = new Set(keys.filter((key) => !isOver(key)).map(({ label }) => label));
  const names = [TEXT.own, ...Array.from({ length: taken.size }, (_, index) => `${TEXT.own} ${index + 2}`)];
  return { worlds: worlds.filter(({ status }) => status !== 'finished'), residents: people, days: settings.key_days, name: names.find((name) => !taken.has(name)) };
}

const listed = (first, items, id) => [{ value: '', label: first }, ...items.map((item) => ({ value: item[id], label: item.name }))];

function kindField({ worlds, residents }, chosen) {
  const missing = { world: !worlds.length, resident: !residents.length, life: !residents.length, host: !worlds.some(({ hosted }) => hosted) };
  const content = (type) => h('span.scope-option', null, h('strong', null, KEY_SCOPE[type]), h('span.small.soft', null, missing[type] ? TEXT.missing[type] : TEXT.about[type]));
  return pickField({ name: 'type', label: TEXT.what, value: missing[chosen] ? 'all' : chosen,
    options: Object.keys(TEXT.about).filter((type) => !isResearch || type !== 'life').map((value) => ({ value, content: content(value), disabled: missing[value] })) });
}

function groupField(residents) {
  if (residents.length > FEW) return lifeSelection(residents);
  return pickField({ name: 'residents', label: TEXT.pick, multiple: true, options: residents.map((resident) => ({ value: resident.resident_id, content: person(resident) })) });
}

// Whatever belongs to another choice is out of sight, not checked and not sent.
function offer(part, isWanted) {
  part.hidden = !isWanted;
  for (const field of part.querySelectorAll('input, select')) field.disabled = !isWanted;
}

function lifeFields(choices, hints) {
  const { residents } = choices;
  const started = residents.filter(({ enabled }) => enabled).length;
  const steps = numberField({ name: 'steps', label: TEXT.steps[0], help: TEXT.steps[1], value: hints.steps ?? STEPS, min: 1, max: 10000 });
  const who = selectField({ name: 'person', label: TEXT.person, value: hints.resident ?? 'any', options: [
    { value: 'any', label: started ? TEXT.started(started) : TEXT.everyone }, { value: 'group', label: TEXT.group },
    ...residents.map(({ resident_id: value, name }) => ({ value, label: name })),
  ] });
  const group = residents.length > 0 && groupField(residents);
  return {
    // The number is the limit of the connection, or without one what the residents begin with, if anybody needs it.
    show(values) {
      if (group) offer(group, values.person === 'group');
      const [label, help] = values.endless ? TEXT.first : TEXT.steps;
      fill(steps.querySelector('label'), label);
      fill(steps.querySelector('.field-help'), help);
      offer(steps, !values.endless || audienceOf(choices, values).idle.length > 0);
    },
    node: h('div.form', null, h('div.scope-more', null, who, steps), group,
      h('details', null, h('summary', null, TEXT.more), h('div.form', null,
        switchField({ name: 'endless', label: TEXT.endless, help: TEXT.endlessHelp }),
        residents.some(({ web_sources: pages }) => pages.length) && switchField({ name: 'web', label: TEXT.web, help: TEXT.webHelp })))),
  };
}

function create(ctx, choices, values, request) {
  const count = values.type === 'life' ? audienceOf(choices, values).chosen.length : 1;
  if (!count || count > MOST_STARTED) throw new Error(TEXT.tooMany);
  return ctx.api.post('/keys', toRequest(choices, values, request));
}

// Most people have an AI that only chats. It is told here, before a connection is made that it could not use.
const byHand = (ctx, close) => notice({
  text: isOwnComputer(location.hostname) ? TEXT.local : TEXT.chat,
  action: button(TEXT.how, { small: true, onclick: (node) => runAction(node, async () => {
    const { recipes } = await ctx.api.get('/recipes');
    close();
    openWay(recipes.find(({ links }) => links));
  }) }),
});

// hints: { world, life, resident, steps } from the page that led here.
export async function openInvite(ctx, hints = {}) {
  const choices = await loadChoices(ctx.api);
  if (ctx.signal.aborted) return;
  const wanted = hints.world ? 'world' : hints.life && !isResearch ? 'life' : 'all';
  const life = !isResearch && lifeFields(choices, hints);
  const parts = {
    world: h('div', null, selectField({ name: 'world_id', label: TEXT.world, options: listed(TEXT.pickWorld, choices.worlds, 'id'), value: hints.world ?? '' })),
    resident: h('div', null, selectField({ name: 'resident_id', label: TEXT.resident, options: listed(TEXT.pickResident, choices.residents, 'resident_id'), value: '' })),
    ...(life && { life: life.node }),
  };
  const said = h('p.invite-said', { 'aria-live': 'polite' });
  const request = crypto.randomUUID();
  const overlay = openForm({
    title: TEXT.title, width: 760, action: TEXT.create,
    fields: [
      byHand(ctx, () => overlay.close()),
      kindField(choices, wanted), Object.values(parts),
      h('div.scope-more', null, textField({ name: 'label', label: TEXT.name, help: TEXT.nameHelp, value: choices.name, max: 60 }),
        numberField({ name: 'days', label: TEXT.days, value: choices.days, min: 1, max: 365 })),
      said,
    ],
    onSubmit: async (values) => {
      const made = await create(ctx, choices, values, request);
      overlay.close(); // First, so that the next window gives the keyboard back to the button all of this began with.
      showWayIn(ctx, made);
    },
  });
  const form = overlay.node.querySelector('form');
  function show() {
    const { type } = readForm(form);
    for (const [name, part] of Object.entries(parts)) offer(part, name === type);
    if (type === 'life') life.show(readForm(form));
    fill(said, sayBack(choices, readForm(form)));
  }
  form.addEventListener('input', show);
  show();
  form.querySelector('input:checked')?.focus();
}
