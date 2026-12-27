import { button } from '../components.mjs';
import { FieldError, numberField, openForm, readForm, selectField, textField } from '../forms.mjs';
import { openDrawer, runAction } from '../overlay.mjs';
import { fill, formatDate, h } from '../ui.mjs';
import { groupFields } from './experiment-groups.mjs';
import { capacityField } from './world-capacity.mjs';
import { configField, readConfig } from './world-config.mjs';
import { sampleFields } from './world-study.mjs';

export const DESIGN = { isolated: '隔離對照', mixed: '混居互動' };
export const ABOUT = {
  isolated: '各組在各自的世界做決定。可勾選相同居民，比較有沒有提供教材時的選擇。',
  mixed: '各組在同一個世界交流。每人只能參加一組，至少兩回合。未提供教材的居民也可能聽到其他人的說法。',
};

const TEXT = {
  title: '建立實驗', submit: '建立草稿', done: '實驗已建好。確認分組後就能開始。', name: '實驗名稱', template: '世界範本',
  design: '分組方式', corpus: '固定教材', none: '不提供', noReading: '還沒有教材。可先回到分組實驗，按「固定教材」。',
  exposure: '選好後，勾選哪些組別能看到這份教材。', more: '更多設定', rounds: '總共幾回合',
  purpose: '目的', guidelines: '守則', public: '參加的居民都會看到。', seed: '起始數字', random: '各組共用同一個數字。留空由紀元選。',
  intro: '每位居民都用研究副本參加。實驗中記憶固定，本人不受影響。',
  shop: '採購由居民各自進行。要讓各組交流，請改選其他範本。',
  plan: '先建立草稿。開始後，仍需要 AI 連進每個世界做決定。',
  noResidents: '這個紀元還沒有居民。先加入居民，再回來安排分組。', addResident: '加一位居民',
  visible: '居民會看到這個名稱。請避免寫出組別或期待的答案。',
};

function templateFields(templates) {
  const first = templates.find((template) => template.id === 'tool_choice') ?? templates[0];
  const options = templates.map(({ id: value, name: label }) => ({ value, label }));
  const template = selectField({ name: 'template', label: TEXT.template, value: first.id, options });
  const design = selectField({ name: 'design', label: TEXT.design, value: 'isolated',
    options: Object.entries(DESIGN).map(([value, label]) => ({ value, label })) });
  const message = h('p.field-help', { role: 'status' });
  const rounds = numberField({ name: 'max_rounds', label: TEXT.rounds, value: 3, min: 1, max: 1000 });
  const type = template.querySelector('select');
  const mode = design.querySelector('select');
  const count = rounds.querySelector('input');
  const shared = h('div.form');
  const own = h('div.form');
  const saved = new Map();
  let current = first;
  let members = [];

  function updateMode() {
    const individual = current.mode !== 'rounds';
    rounds.hidden = individual;
    count.disabled = individual;
    mode.options[1].disabled = individual;
    if (individual) mode.value = 'isolated';
    count.min = mode.value === 'mixed' ? '2' : '1';
    fill(message, individual ? TEXT.shop : ABOUT[mode.value]);
  }

  function updatePeople(people, values = type.form ? readForm(type.form) : {}) {
    members = people;
    const fields = current.config.filter((field) => field.type === 'resident_text');
    fill(own, people.length > 0 && fields.map((field) => configField(field, people, values, current.id)));
  }

  function update() {
    if (type.form) saved.set(current.id, readForm(type.form));
    current = templates.find(({ id }) => id === type.value);
    const values = saved.get(current.id) ?? {};
    // Only the server sets discussion according to the assigned design.
    const fields = current.config.filter((field) => field.type !== 'resident_text' && field.key !== 'discussion');
    fill(shared, fields.map((field) => configField(field, [], values, current.id)));
    updatePeople(members, values);
    updateMode();
  }
  type.addEventListener('change', update);
  mode.addEventListener('change', updateMode);
  update();
  return { node: [template, design, message, shared, rounds], own, updatePeople, read: (values) => readConfig(current, values) };
}

function readingField(corpora, groups) {
  const options = corpora.map(({ id, name, created_at }) => ({ label: name + ' · ' + formatDate(created_at), value: id }));
  const field = selectField({ name: 'corpus_id', label: TEXT.corpus, help: corpora.length ? TEXT.exposure : TEXT.noReading,
    value: '', optional: true, options: [{ label: TEXT.none, value: '' }, ...options] });
  const input = field.querySelector('select');
  input.addEventListener('change', () => groups.setReading(Boolean(input.value)));
  return field;
}

async function create(ctx, corpora) {
  const [{ templates }, { eras }] = await Promise.all([
    ctx.api.get('/templates', { signal: ctx.signal }),
    ctx.api.get('/eras', { query: { members: 1 }, signal: ctx.signal }),
  ]);
  if (ctx.signal.aborted) return;
  const people = eras.flatMap(({ members }) => members);
  if (!people.length) return openDrawer({ title: TEXT.title, body: h('div.stack', null,
    h('p', null, TEXT.noResidents), button(TEXT.addResident, { href: '#/residents?new=1' })) });
  const settings = templateFields(templates);
  const samples = sampleFields(ctx);
  const groups = groupFields(eras.filter((era) => era.members.length), (ids) => {
    const selected = people.filter(({ id }) => ids.has(id));
    settings.updatePeople(selected);
    samples.update(selected.filter((resident) => resident.era_id === 'living'));
  });
  openForm({
    title: TEXT.title, action: TEXT.submit, done: TEXT.done, kind: 'drawer', width: 620,
    fields: [
      h('p.soft', null, TEXT.intro), textField({ name: 'name', label: TEXT.name, help: TEXT.visible, max: 48 }),
      settings.node, readingField(corpora, groups), groups.node, settings.own,
      h('details', null, h('summary', null, TEXT.more), h('div.form', null, samples.node,
        numberField({ name: 'seed', label: TEXT.seed, min: 1, max: 2147483648, optional: true, help: TEXT.random }),
        capacityField(people.length),
        textField({ name: 'purpose', label: TEXT.purpose, help: TEXT.public, max: 1000, lines: 2, optional: true }),
        textField({ name: 'guidelines', label: TEXT.guidelines, help: TEXT.public, max: 2000, lines: 3, optional: true }))),
      h('p.soft.small', null, TEXT.plan),
    ],
    onSubmit: async (values) => {
      const { name, template, design, seed, max_rounds, purpose, guidelines, parallelism, corpus_id } = values;
      if (!name) throw new FieldError('name', '請填寫實驗名稱。');
      const assigned = groups.read(values);
      const snapshots = samples.read(assigned.flatMap((group) => group.residents), values);
      const { experiment } = await ctx.api.post('/experiments', {
        name, template, design, seed, max_rounds, purpose, guidelines, parallelism, corpus_id,
        groups: assigned, snapshots, config: settings.read(values),
      });
      if (!ctx.signal.aborted) ctx.go('/experiments/' + experiment.id);
    },
  });
}

export const createButton = (ctx, corpora) => button(TEXT.title, {
  variant: 'primary', icon: 'add', onclick: (node) => runAction(node, () => create(ctx, corpora)),
});
