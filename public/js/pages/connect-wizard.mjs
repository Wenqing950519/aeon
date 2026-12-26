// 發一把鑰匙: who it is for, what it may do, then how to plug it in. The key itself is only ever held in this dialog.
import { button, copyField, mark } from '../components.mjs';
import { numberField, pickField, readForm, selectField, textField } from '../forms.mjs';
import { openOverlay, runAction } from '../overlay.mjs';
import { fill, h, timeAgo } from '../ui.mjs';
import { KEY_SCOPE } from '../words.mjs';
import { recipeBrowser } from './connect-recipes.mjs';

const TEXT = {
  title: '發一把鑰匙',
  steps: ['給誰用', '可以做什麼', '接上去'],
  label: '這把鑰匙叫什麼',
  labelHelp: '取一個之後認得出來的名字。一個 AI 帳號用一把，要收回時才不會影響別人。',
  labelExample: '例如：我的筆電',
  client: '要給哪個 AI 用',
  clientHelp: '哪一家都可以，也可以是這台電腦上的模型。',
  scope: '它可以做什麼',
  when: {
    all: '自己用的 AI，想讓它有什麼做什麼。不確定就選這個。',
    world: '只想讓它參加一個世界，碰不到其他世界。',
    resident: '讓這個 AI 固定扮演同一位居民。',
    host: '讓它專門判定自由世界的結果，不替居民做決定。',
    assignment: '只請它做你交辦的事，不進世界。',
  },
  none: { world: '還沒有可以參加的世界，所以不能選。', resident: '還沒有居民，所以不能選。' },
  world: '哪一個世界',
  resident: '哪一位居民',
  days: '幾天後失效',
  daysHelp: '1 到 365 天。隨時可以提早收回。',
  back: '上一步',
  next: '下一步：可以做什麼',
  create: '發出鑰匙',
  finish: '完成',
  once: '現在就複製，關掉這個視窗後不會再顯示。',
  copyKey: '複製鑰匙',
  waiting: '等待這把鑰匙第一次連上…',
  connected: '已連上',
  unknownTool: '工具未知',
};
const SUGGESTIONS = ['這台電腦上的模型', '手機上的聊天 AI'];
const DEFAULT_DAYS = 30;
const LAST = TEXT.steps.length - 1;

async function loadChoices(api) {
  const [{ worlds }, { residents }, { settings }] = await Promise.all([api.get('/worlds'), api.get('/residents'), api.get('/aeon/settings')]);
  const named = (items) => items.map(({ id, name }) => ({ value: id, label: name }));
  return {
    days: settings.key_days ?? DEFAULT_DAYS,
    world: named(worlds.filter(({ status }) => status !== 'finished')),
    resident: named(residents.filter(({ status }) => status === 'active')),
  };
}

function whoSection(hints) {
  const client = textField({ name: 'client_hint', label: TEXT.client, help: TEXT.clientHelp, optional: true, max: 80 });
  const options = h('datalist', { id: 'connect-clients' }, [...new Set([...hints, ...SUGGESTIONS])].map((value) => h('option', { value })));
  client.querySelector('input').setAttribute('list', options.id);
  return h('section.form', null, textField({ name: 'label', label: TEXT.label, help: TEXT.labelHelp, placeholder: TEXT.labelExample, max: 60 }), client, options);
}

function scopeSection(choices) {
  const isEmpty = (type) => choices[type]?.length === 0;
  const content = (type) => h('span.scope-option', null, h('strong', null, KEY_SCOPE[type]), h('span.small.soft', null, isEmpty(type) ? TEXT.none[type] : TEXT.when[type]));
  const pick = pickField({ name: 'type', label: TEXT.scope, value: 'all', options: Object.keys(TEXT.when).map((value) => ({ value, content: content(value), disabled: isEmpty(value) })) });
  const targets = ['world', 'resident'].map((type) => ({ type, node: selectField({ name: `${type}_id`, label: TEXT[type], options: choices[type] }) }));
  function showTarget(picked) {
    for (const { type, node } of targets) {
      node.hidden = type !== picked;
      node.querySelector('select').disabled = node.hidden;
    }
  }
  pick.addEventListener('change', (event) => showTarget(event.target.value));
  showTarget('all');
  return h('section.form', null, pick,
    h('div.scope-more', null, targets.map(({ node }) => node), numberField({ name: 'days', label: TEXT.days, help: TEXT.daysHelp, value: choices.days, min: 1, max: 365 })));
}

const toRequest = ({ label, client_hint: hint, days, type, world_id: world, resident_id: resident }) => ({
  label, days, ...(hint && { client_hint: hint }),
  scope: { type, ...(type === 'world' && { world_id: world }), ...(type === 'resident' && { resident_id: resident }) },
});

// Follows the new key on the page's own refresh loop, until the dialog is gone.
function liveLine(ctx, key, dialog) {
  let latest = { last_seen: null, last_client: null };
  async function load() {
    if (latest.last_seen || !dialog.isConnected) return latest;
    const { keys } = await ctx.api.get('/keys', { signal: ctx.signal });
    const { last_seen, last_client } = keys.find(({ id }) => id === key.id) ?? latest;
    latest = { last_seen, last_client };
    return latest;
  }
  const line = ctx.live({
    selector: 'div.connect-live',
    load,
    draw: (seen) => (seen.last_seen
      ? h('span.row', null, mark({ label: TEXT.connected, mark: 'done', tone: 'done' }), timeAgo(seen.last_seen), h('span.clip.soft', null, seen.last_client ?? TEXT.unknownTool))
      : mark({ label: TEXT.waiting, mark: 'waiting', tone: 'waiting' })),
  });
  line.setAttribute('aria-live', 'polite');
  return line;
}

// The recipe of the tool the admin named, or else the first one that actually uses the key.
const pickRecipe = (recipes, secret, hint) => recipes.find(({ title }) => title === hint)
  ?? recipes.find(({ steps }) => steps.some(({ copy }) => copy?.includes(secret)));

const plugIn = ({ secret, recipes }, hint) => h('div.connect-plug', null,
  h('div', null, h('p.strong', null, TEXT.once), copyField(secret, { label: TEXT.copyKey })),
  recipeBrowser(recipes, pickRecipe(recipes, secret, hint)));

export async function openKeyWizard(ctx, hints) {
  const choices = await loadChoices(ctx.api);
  if (ctx.signal.aborted) return;
  const sections = [whoSection(hints), scopeSection(choices)];
  const form = h('form', { id: 'connect-form', novalidate: true }, sections);
  const progress = h('ol.wizard-steps', null, TEXT.steps.map((text) => h('li', null, text)));
  const stage = h('div.connect-wizard', null, progress, form);
  const foot = h('div.connect-foot');
  const problem = h('p.field-error', { role: 'alert' });
  let at = 0;

  function show(step, ...tools) {
    at = step;
    for (const [index, node] of [...progress.children].entries()) {
      node.classList.toggle('is-done', index < step);
      if (index === step) node.setAttribute('aria-current', 'step');
      else node.removeAttribute('aria-current');
    }
    for (const [index, section] of sections.entries()) section.hidden = index !== step;
    fill(problem);
    fill(foot, tools);
  }

  const submit = (label) => button(label, { variant: 'primary', type: 'submit', form: form.id });
  const showWho = () => show(0, submit(TEXT.next));
  const showScope = () => show(1, problem, button(TEXT.back, { onclick: showWho }), submit(TEXT.create));

  const overlay = openOverlay({ title: TEXT.title, width: 860, body: stage, foot, onClose: () => ctx.refresh() });

  async function create(node) {
    const values = readForm(form);
    const made = await runAction(node, () => ctx.api.post('/keys', toRequest(values)));
    if (!made) return;
    overlay.lock(); // The key cannot be shown again, so a stray click must not throw it away.
    show(LAST, liveLine(ctx, made.key, overlay.node), button(TEXT.finish, { variant: 'primary', onclick: overlay.close }));
    const plug = plugIn(made, values.client_hint);
    form.replaceWith(plug);
    plug.querySelector('.copy .btn').focus();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const wrong = sections[at].querySelector('input:invalid, select:invalid');
    if (wrong) wrong.reportValidity();
    else if (at === 0) showScope();
    else create(event.submitter);
  });
  showWho();
  form.querySelector('input').focus();
}
