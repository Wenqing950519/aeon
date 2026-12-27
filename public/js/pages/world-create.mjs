// The form behind 開一個世界: how it is played, who takes part, how long it goes on. Everything else has a good answer
// already and waits behind 更多設定. The last sentence says what pressing the button does.
import { button, notice } from '../components.mjs';
import { numberField, openForm, pickField, readForm, switchField, textField } from '../forms.mjs';
import { toast } from '../overlay.mjs';
import { nameSome } from '../rounds.mjs';
import { fill, h } from '../ui.mjs';
import { pastePeople } from './people-paste.mjs';
import { addResident } from './resident-form.mjs';
import { capacityField } from './world-capacity.mjs';
import { configField, readConfig } from './world-config.mjs';
import { pickPeople } from './world-pick.mjs';
import { studyFields } from './world-study.mjs';

const TEXT = {
  title: '開一個世界', submit: '開這個世界', started: '世界開始了。', waits: (why) => `世界開好了，還沒開始：${why}`,
  template: '選一個範本', name: '世界的名字', like: (example) => `例如：${example}`,
  residentsHelp: (min, max, picked) => `可以選 ${min} 到 ${max} 位，已經選了 ${picked} 位。`,
  nobody: '還沒有居民。先加一位，加好之後會回到這裡，接著開這個世界。', addResident: '加一位居民', addMany: '貼上名單',
  addFirst: '這個世界還沒有居民。請先按「加一位居民」。', pickSomeone: (min, max) => `請選 ${min} 到 ${max} 位居民。`,
  rounds: '總共幾回合', roundsHelp: '做完會自己停下來。進行中隨時可以改，停下來之後也能再加。',
  more: '更多設定', purpose: '目的', purposeHelp: '居民都會讀到這句話。',
  turn: '誰來推進回合',
  auto: '自動進行', autoHelp: '大家都決定好就結算，接著開下一回合。',
  manual: '我來按', manualHelp: '每回合由你結算，再開下一回合。',
  guidelines: '守則', guidelinesHelp: '這個世界的所有居民都會看到。',
  freeze: '凍結記憶', freezeHelp: '居民從頭到尾用開始那一刻的記憶，新的心得不會影響這個世界。',
};
const EXAMPLE = {
  tool_choice: '整理訪談紀錄時，居民會選能離線用的工具，還是能多人編輯的工具？',
  geo_eval: '兩款背包的規格與點數相同，看大家推薦哪款、引用哪一份說明。',
  harbor: '三個人搶一批不夠分的貨，看誰先買、誰會先跟別人講好。',
  procurement: '預算剛好夠用，看他會先比價還是直接買，會不會超出預算。',
  freeform: '四個人要決定聚餐吃什麼，一回合一回合看最後怎麼談成。',
};
const FIRST_ROUNDS = 5;

// What pressing the button does, told by the template.
const settling = (mode) => (mode === 'manual' ? '大家都決定好之後，由你按結算' : '大家都決定好就看結果，接著下一回合');
const evaluating = (people, { max_rounds: rounds, mode }) => `按下去就開始第一回合。${people}各自看到打亂順序的選項，${settling(mode)}，總共 ${rounds} 回合。`;
const WILL = {
  tool_choice: evaluating, geo_eval: evaluating,
  harbor: (people, { max_rounds: rounds, mode }) => `按下去就開始第一回合。${people}同時做決定，${settling(mode)}，總共 ${rounds} 回合。`,
  freeform: (people, { max_rounds: rounds }) => `按下去就開始第一回合。${people}說想做什麼，再由主持人決定發生了什麼事，總共 ${rounds} 回合。`,
  procurement: (people) => `按下去之後，${people}各自到模擬商店採購，用的是虛擬點數，做完就結束。`,
};
const BY_AI = '替居民做決定的是 AI，開好之後會告訴你怎麼讓它來做。';

const choice = (title, text, example) => h('span.option', null, h('strong', null, title), h('span.small.soft', null, text), example && h('span.small.option-example', null, TEXT.like(example)));

const today = () => new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric' }).format(new Date());
// Residents see the world name. Keep the default comparison question free of citation cues.
const nameFor = (template) => `${template.id === 'geo_eval' ? '選項比較' : template.name} ${today()}`;
const hasRounds = (template) => template.mode === 'rounds';

function toRequest(template, values, study) {
  const { min, max } = template.seats;
  const residents = values.residents ?? [];
  if (residents.length < min || residents.length > max) throw new Error(TEXT.pickSomeone(min, max));
  const pace = hasRounds(template) ? { max_rounds: values.max_rounds, mode: values.mode } : {};
  return {
    name: values.name, template: template.id, purpose: values.purpose, guidelines: values.guidelines, freeze_memory: values.freeze_memory,
    residents, parallelism: values.parallelism, config: readConfig(template, values), ...pace, seed: values.seed, research: study.read(values),
  };
}

const roundsField = (values) => numberField({ name: 'max_rounds', label: TEXT.rounds, help: TEXT.roundsHelp, value: values.max_rounds ?? FIRST_ROUNDS, min: 1, max: 1000 });

const paceField = (values) => pickField({
  name: 'mode', label: TEXT.turn, value: values.mode ?? 'auto',
  options: [{ value: 'auto', content: choice(TEXT.auto, TEXT.autoHelp) }, { value: 'manual', content: choice(TEXT.manual, TEXT.manualHelp) }],
});

// Pressing the button starts the world as well. If it cannot start, it waits there with a button of its own.
async function create(ctx, request) {
  const { world } = await ctx.api.post('/worlds', request);
  try {
    await ctx.api.post(`/worlds/${world.id}/start`);
    toast(TEXT.started);
  } catch (error) {
    toast(TEXT.waits(error.message), { tone: 'red' });
  }
  ctx.go(`/worlds/${world.id}`);
}

const readEras = async (ctx) => {
  const { eras } = await ctx.api.get('/eras', { query: { members: 1 } });
  return { eras, people: eras.flatMap(({ members }) => members) };
};

// Who is ticked at first: whoever the page before this one named, otherwise as many as the template likes to have.
function firstPicked({ query }, people, template) {
  const named = (query.picked?.split(',') ?? [query.sample && query.source]).filter((id) => people.some((row) => row.id === id));
  if (named.length) return named;
  const era = query.era ?? people[0]?.era_id;
  return people.filter((row) => row.era_id === era).slice(0, template.seats.default).map(({ id }) => id);
}

export async function openCreateWorld(ctx) {
  const [{ templates }, { settings }, read] = await Promise.all([ctx.api.get('/templates'), ctx.api.get('/aeon/settings'), readEras(ctx)]);
  let { eras, people } = read;
  let hasPicked = Boolean(ctx.query.picked || ctx.query.sample);

  const templateOf = (values) => templates.find(({ id }) => id === values.template) ?? templates[0];
  const [names, purposes] = [new Set(templates.map(nameFor)), new Set(templates.map(({ purpose }) => purpose))];
  const name = textField({ name: 'name', label: TEXT.name, value: nameFor(templates[0]), max: 60 });
  const purpose = textField({ name: 'purpose', label: TEXT.purpose, help: TEXT.purposeHelp, value: templates[0].purpose, max: 1000, lines: 2 });
  const [who, main, more, will, help] = [h('div'), h('div.form'), h('div.form'), h('div', { 'aria-live': 'polite' }), h('p.field-help')];
  const capacity = capacityField(Math.max(1, people.length));
  const study = studyFields(ctx);
  let chooser = null;

  async function addMany(profiles, batch) {
    const { id, version } = eras.find(({ kind }) => kind === 'living');
    const { members } = await ctx.api.post(`/eras/${id}/import`, { batch, profiles, version });
    await joined(members);
  }

  function drawPeople(first) {
    const living = eras.find(({ kind }) => kind === 'living');
    const tools = [
      button(TEXT.addResident, { small: true, icon: 'add', onclick: () => addResident(ctx, (resident) => joined([resident])) }),
      button(TEXT.addMany, { small: true, onclick: () => pastePeople(ctx, living, addMany) }),
    ];
    chooser = pickPeople({ eras, people, first, help, tools, currentMax: (values) => templateOf(values).seats.max });
    fill(who, people.length ? chooser.node : notice({ text: TEXT.nobody, action: h('div.row', null, tools) }));
  }

  // The parts that depend on the template and on who was picked. What is already typed stays.
  function drawVarying(values) {
    const template = templateOf(values);
    const chosen = people.filter(({ id }) => values.residents?.includes(id));
    const { min, max } = template.seats;
    chooser.refresh(chosen.length, max);
    capacity.querySelector('input').max = String(Math.max(1, chosen.length));
    fill(help, TEXT.residentsHelp(min, max, chosen.length));
    study.update(chosen, template);
    const [own, shared] = [template.config.filter(({ type }) => type === 'resident_text'), template.config.filter(({ type }) => type !== 'resident_text')];
    fill(main, [...shared, ...chosen.length ? own : []].map((field) => configField(field, chosen, values, template.id)), hasRounds(template) && roundsField(values));
    fill(more, hasRounds(template) && paceField(values));
    tellWhatHappens(values);
  }

  function tellWhatHappens(values) {
    const template = templateOf(values);
    const chosen = people.filter(({ id }) => values.residents?.includes(id)).map((resident) => resident.name);
    const plan = WILL[template.id]?.(nameSome(chosen), { max_rounds: FIRST_ROUNDS, ...values });
    fill(will, chosen.length >= template.seats.min && notice({ text: [plan, BY_AI, study.tell()] }));
  }

  const first = firstPicked(ctx, people, templates[0]);
  drawPeople(first);
  const overlay = openForm({
    title: TEXT.title, action: TEXT.submit, kind: 'drawer', width: 620,
    fields: [
      pickField({ name: 'template', label: TEXT.template, value: templates[0].id, options: templates.map((template) => ({ value: template.id, content: choice(template.name, template.summary, EXAMPLE[template.id]) })) }),
      who, main, name,
      h('details.form-part', null, h('summary', null, TEXT.more),
        h('div.form', null, purpose, more, capacity, study.node,
          textField({ name: 'guidelines', label: TEXT.guidelines, help: TEXT.guidelinesHelp, value: settings.default_guidelines, lines: 4, max: 2000, optional: true }),
          switchField({ name: 'freeze_memory', label: TEXT.freeze, help: TEXT.freezeHelp }))),
      will,
    ],
    onSubmit: async (values) => {
      if (!people.length) throw new Error(TEXT.addFirst);
      await create(ctx, toRequest(templateOf(values), values, study));
    },
  });
  const form = overlay.node.querySelector('form');
  const values = () => readForm(form);

  // Whoever was added on the way is ticked at once, as far as there is room.
  async function joined(added) {
    const { residents = [], ...rest } = values();
    const picked = [...residents, ...added.map(({ id }) => id)].slice(0, templateOf(rest).seats.max);
    ({ eras, people } = await readEras(ctx));
    hasPicked = true;
    drawPeople(picked);
    drawVarying(values());
  }

  function follow(field, known, wanted) {
    const input = field.querySelector('.input');
    if (known.has(input.value.trim())) input.value = wanted;
  }

  form.addEventListener('change', ({ target }) => {
    if (['max_rounds', 'mode'].includes(target.name)) return tellWhatHappens(values());
    if (!['template', 'residents', 'condition'].includes(target.name)) return;
    hasPicked ||= target.name === 'residents';
    const template = templateOf(values());
    if (!hasPicked) {
      const suggested = firstPicked(ctx, people, template);
      for (const box of form.querySelectorAll('[name="residents"]')) box.checked = suggested.includes(box.value);
    }
    follow(name, names, nameFor(template));
    follow(purpose, purposes, template.purpose);
    const formValues = values();
    if (target.name === 'template') delete formValues['config.question'];
    drawVarying(formValues);
  });
  drawVarying({ template: templates[0].id, residents: first });
  form.querySelector('[name="template"]').focus(); // The first question, not the first text to type.
  return overlay;
}
