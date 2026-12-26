// The form behind 開一個世界. The settings of each template are built from what the API says about it.
import { button, emptyState, person } from '../components.mjs';
import { numberField, openForm, pickField, readForm, switchField, textField } from '../forms.mjs';
import { openOverlay } from '../overlay.mjs';
import { fill, h } from '../ui.mjs';

const TEXT = {
  title: '開一個世界', submit: '開這個世界', done: '世界開好了，按「開始」就會進行第一回合。',
  template: '選一個範本', name: '世界的名字', namePlaceholder: '例如：晨間港口',
  purpose: '你想觀察什麼', residents: '誰在裡面', residentsHelp: (min, max) => `選 ${min} 到 ${max} 位居民。`,
  settings: '這個範本的設定',
  pace: '怎麼進行', turn: '誰來推進回合', rounds: '最多幾回合', roundsHelp: '跑到這裡會自己停下來，之後可以再提高。',
  auto: '自動進行', autoHelp: '大家都交了就結算，接著開下一回合。',
  manual: '我來按', manualHelp: '每回合由你結算，再開下一回合。',
  advanced: '守則與進階選項', guidelines: '守則', guidelinesHelp: '這個世界的所有居民都會看到。',
  freeze: '凍結記憶', freezeHelp: '居民從頭到尾用開始那一刻的記憶，新的心得不會影響這個世界。',
  nobody: '還沒有居民。先加一位居民，才能開世界。', addResident: '加一位居民',
  pickSomeone: (min, max) => `請選 ${min} 到 ${max} 位居民。`,
};
const TAGLINE = {
  harbor: '多位居民的市集',
  procurement: '一位居民的採購任務',
  freeform: '自由世界，由主持人判定',
};
const DEFAULT_ROUNDS = 10;
const CONFIG = 'config.';
const LONG_TEXT = 100;

const option = (title, text, side) => h('span.option', null, h('span.row-wide', null, h('strong', null, title), side && h('span.tiny.quiet', null, side)), h('span.small.soft', null, text));
const section = (title, ...content) => h('section.form-part', null, h('h3', null, title), content);

function configField(field, chosen, values) {
  const name = `${CONFIG}${field.key}`;
  const value = values[name] ?? field.default;
  if (field.type === 'integer') return numberField({ ...field, name, value });
  if (field.type === 'text') return textField({ ...field, name, value, optional: !field.required, lines: field.max > LONG_TEXT ? 3 : undefined });
  return h('div.field', null, h('span.field-label', null, field.label), h('p.field-help', null, field.help), chosen.map((resident) => {
    const own = `${name}.${resident.id}`;
    return textField({ name: own, label: resident.name, value: values[own], max: field.max, optional: true });
  }));
}

// { 'config.supply': 3, 'config.roles.res_1': '…' } becomes { supply: 3, roles: { res_1: '…' } }
function readConfig(template, values) {
  const config = {};
  for (const { key, type } of template.config) {
    const name = `${CONFIG}${key}`;
    if (type === 'resident_text') {
      const own = Object.entries(values).filter(([field]) => field.startsWith(`${name}.`));
      config[key] = Object.fromEntries(own.map(([field, text]) => [field.slice(name.length + 1), text]));
    } else if (values[name] !== undefined) config[key] = values[name];
  }
  return config;
}

function toRequest(template, values) {
  const { min, max } = template.seats;
  const residents = values.residents ?? [];
  if (residents.length < min || residents.length > max) throw new Error(TEXT.pickSomeone(min, max));
  const pace = template.mode === 'rounds' ? { max_rounds: values.max_rounds, mode: values.mode } : {};
  return {
    name: values.name, template: template.id, purpose: values.purpose, guidelines: values.guidelines, freeze_memory: values.freeze_memory,
    residents, config: readConfig(template, values), ...pace,
  };
}

const paceFields = (values) => section(TEXT.pace,
  pickField({
    name: 'mode', label: TEXT.turn, value: values.mode ?? 'auto',
    options: [{ value: 'auto', content: option(TEXT.auto, TEXT.autoHelp) }, { value: 'manual', content: option(TEXT.manual, TEXT.manualHelp) }],
  }),
  numberField({ name: 'max_rounds', label: TEXT.rounds, help: TEXT.roundsHelp, value: values.max_rounds ?? DEFAULT_ROUNDS, min: 1, max: 1000 }));

const advancedFields = (guidelines) => h('details.form-part', null, h('summary', null, TEXT.advanced),
  textField({ name: 'guidelines', label: TEXT.guidelines, help: TEXT.guidelinesHelp, value: guidelines, lines: 4, max: 2000, optional: true }),
  switchField({ name: 'freeze_memory', label: TEXT.freeze, help: TEXT.freezeHelp }));

const explainEmpty = (ctx) => openOverlay({
  title: TEXT.title,
  body: ({ close }) => emptyState({ text: TEXT.nobody, action: button(TEXT.addResident, { icon: 'add', variant: 'primary', onclick: () => { close(); ctx.go('/residents', { new: 1 }); } }) }),
});

export async function openCreateWorld(ctx) {
  const [{ templates }, { residents }, { settings }] = await Promise.all([ctx.api.get('/templates'), ctx.api.get('/residents'), ctx.api.get('/aeon/settings')]);
  const people = residents.filter(({ status }) => status === 'active');
  if (!people.length) return explainEmpty(ctx);

  const templateOf = (values) => templates.find(({ id }) => id === values.template) ?? templates[0];
  const purposes = new Set(templates.map(({ purpose }) => purpose));
  const varying = h('div.form');
  const help = h('p.field-help');
  const purpose = textField({ name: 'purpose', label: TEXT.purpose, value: templates[0].purpose, max: 1000, lines: 2 });

  // The part that depends on the template and on who was picked. What is already typed stays.
  function drawVarying(values) {
    const template = templateOf(values);
    const chosen = people.filter(({ id }) => values.residents?.includes(id));
    fill(help, TEXT.residentsHelp(template.seats.min, template.seats.max));
    fill(varying, section(TEXT.settings, template.config.map((field) => configField(field, chosen, values))), template.mode === 'rounds' && paceFields(values));
  }

  const suggest = (template) => people.slice(0, template.seats.default).map(({ id }) => id);
  const first = suggest(templates[0]);
  const overlay = openForm({
    title: TEXT.title, action: TEXT.submit, done: TEXT.done, kind: 'drawer', width: 620,
    fields: [
      pickField({ name: 'template', label: TEXT.template, value: templates[0].id, options: templates.map(({ id, name, summary }) => ({ value: id, content: option(TAGLINE[id] ?? name, summary, name) })) }),
      textField({ name: 'name', label: TEXT.name, placeholder: TEXT.namePlaceholder, max: 60 }),
      purpose,
      h('div.pick-people', null, pickField({ name: 'residents', label: TEXT.residents, multiple: true, value: first, options: people.map((resident) => ({ value: resident.id, content: person(resident) })) }), help),
      varying,
      advancedFields(settings.default_guidelines),
    ],
    onSubmit: async (values) => {
      const { world } = await ctx.api.post('/worlds', toRequest(templateOf(values), values));
      ctx.go(`/worlds/${world.id}`);
    },
  });
  const form = overlay.node.querySelector('form');
  let hasPicked = false;
  form.addEventListener('change', ({ target }) => {
    if (!['template', 'residents'].includes(target.name)) return;
    hasPicked ||= target.name === 'residents';
    if (!hasPicked) {
      const suggested = suggest(templateOf(readForm(form)));
      for (const box of form.querySelectorAll('[name=residents]')) box.checked = suggested.includes(box.value);
    }
    const values = readForm(form);
    const written = purpose.querySelector('.input');
    if (purposes.has(written.value.trim())) written.value = templateOf(values).purpose;
    drawVarying(values);
  });
  drawVarying({ template: templates[0].id, residents: first });
  return overlay;
}
