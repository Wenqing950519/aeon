// Who plays in a new world: the residents themselves, or copies of them for somebody who wants to try something without
// changing anybody. Copies start from what a resident is like now, unless an earlier sample is chosen.
import { button } from '../components.mjs';
import { numberField, selectField, switchField } from '../forms.mjs';
import { fill, formatDate, h } from '../ui.mjs';
import { CONDITION } from '../words.mjs';

const TEXT = {
  who: '本人參加，還是用研究副本', original: '本人，學到的會留下來', copy: (condition) => `研究副本，${condition}`,
  own: '他們寫的心得，經過你同意之後，會留在自己的記憶裡。',
  ownWill: '參加的是本人，學到的經過你同意會留下來。', copyWill: '參加的是研究副本，本人不受影響。',
  copies: '副本做的事不會改到本人。這種世界只有專門為它開的連線才進得來，也可以用聊天 AI 貼一次。',
  others: '從其他紀元選的居民，一定用研究副本參加。',
  condition: {
    full: '帶著名字、個性、核心、記憶、最近的經歷、想追的事和偏好。',
    no_preferences: `和「${CONDITION.full}」一樣，只拿掉偏好。記憶和經歷裡，還是可能看得出他以前怎麼選。`,
    baseline: '只帶著名字、個性和核心，不知道以前發生過什麼。',
  },
  learning: '讓副本也學習', learningHelp: '沒打開的話，副本從頭到尾用開始那一刻的記憶。打開之後，學到的也只留在副本裡。',
  now: '用他現在的樣子', sample: (name) => `${name}要用哪一刻`,
  past: '用以前存下來的樣子', pastHelp: '在居民頁的「比較」存過樣本，才有得選。沒選就用他們現在的樣子。', pickOne: '選一位居民',
  reading: '正在讀取…', retry: '重試', allNow: '全部用現在的樣子', wait: '請先確認每一位要用哪一刻的樣子。',
  seed: '起始數字', seedSame: '同一個數字，加上同樣的設定，世界就從一樣的狀況開始。沒填會自動選一個。',
};
// What the number decides in each template. It never decides what an AI thinks.
const SEED_DECIDES = {
  tool_choice: '決定每位居民看到的工具順序與回答範例。',
  geo_eval: '決定每位居民看到的選項順序與回答範例。',
  procurement: '決定商店裡商品的順序和小價差。',
  harbor: '只影響示範代打怎麼出招，不影響 AI 怎麼想。',
  freeform: '只影響示範代打怎麼出招，不影響 AI 怎麼想。',
};
const OWN = 'original';
const MAX_SEED = 2147483648;

function sampleChoice(person, samples, value) {
  const options = samples.map((item) => ({ value: item.id, label: `${formatDate(item.created_at)}，${item.memory.texts.length} 條記憶，${item.contents.chosen + item.contents.imported} 項偏好` }));
  return selectField({ name: `sample.${person.id}`, label: TEXT.sample(person.name), value, options: [{ label: TEXT.now, value: 'now' }, ...options] });
}

export function sampleFields(ctx, fromSample = false) {
  const samples = h('div.stack.study-samples');
  const cache = new Map();
  const picked = new Map();
  let active = [];
  let editing = '';
  let ready = true;
  let generation = 0;
  if (fromSample) picked.set(ctx.query.source, ctx.query.sample);
  samples.addEventListener('change', ({ target }) => {
    if (target.name.startsWith('sample.')) {
      const id = target.name.slice('sample.'.length);
      if (target.value === 'now') picked.delete(id);
      else picked.set(id, target.value);
    }
  });

  async function fetchOne(person) {
    const id = person.id;
    if (!cache.has(id)) cache.set(id, ctx.api.get(`/residents/${id}/snapshots`, { signal: ctx.signal }));
    const data = await cache.get(id).catch((error) => { cache.delete(id); throw error; });
    return sampleChoice(person, data.snapshots, picked.get(id));
  }

  // Everybody as they are now needs no reading. Only a resident whose earlier sample was asked for does.
  async function renderSamples() {
    const turn = ++generation;
    const wanted = active.filter(({ id }) => editing === id || picked.has(id));
    const chooser = selectField({
      label: TEXT.past, optional: true, value: editing, help: TEXT.pastHelp,
      options: [{ value: '', label: TEXT.pickOne }, ...active.map((row) => ({ label: row.name, value: row.id }))],
    });
    chooser.addEventListener('change', ({ target }) => { editing = target.value; renderSamples(); });
    const fields = h('div.stack');
    fill(samples, chooser, fields);
    ready = !wanted.length;
    if (ready) return;
    fill(fields, h('p.soft', { role: 'status' }, TEXT.reading));
    try {
      const inputs = await Promise.all(wanted.map(fetchOne));
      if (generation !== turn) return;
      fill(fields, inputs);
      ready = true;
    } catch (error) {
      if (generation !== turn) return;
      fill(fields, h('p.field-error', { role: 'alert' }, error.message), h('div.row', null,
        button(TEXT.retry, { small: true, onclick: renderSamples }),
        button(TEXT.allNow, { small: true, onclick: () => { picked.clear(); editing = ''; renderSamples(); } })));
    }
  }

  function update(people) {
    generation++;
    active = people;
    fill(samples);
    ready = true;
    if (!active.length) return;
    if (!active.some(({ id }) => id === editing)) editing = '';
    renderSamples();
  }

  function read(residents, values) {
    if (!ready) throw new Error(TEXT.wait);
    const snapshots = {};
    for (const id of residents) {
      const value = values[`sample.${id}`];
      if (value && value !== 'now') snapshots[id] = value;
    }
    return snapshots;
  }
  return { node: samples, update, read };
}

export function studyFields(ctx) {
  const fromSample = ctx.query.source && ctx.query.sample;
  const condition = selectField({
    name: 'condition', label: TEXT.who, value: fromSample ? 'full' : OWN,
    options: [{ value: OWN, label: TEXT.original }, ...Object.entries(CONDITION).map(([value, label]) => ({ value, label: TEXT.copy(label) }))],
  });
  const select = condition.querySelector('select');
  const notes = h('div.stack');
  const samples = sampleFields(ctx, fromSample);
  const extras = h('div.stack', null, switchField({ name: 'learning', label: TEXT.learning, help: TEXT.learningHelp }), samples.node);
  const seedHelp = h('span');
  const seed = numberField({ name: 'seed', label: TEXT.seed, help: seedHelp, min: 1, max: MAX_SEED, optional: true });
  const node = h('section.form-part', null, condition, notes, extras, seed);
  let isForced = false;
  select.addEventListener('change', () => { isForced = false; });

  // Residents of another era only ever take part as copies.
  function chooseWhoPlays(isMixed) {
    select.options[0].disabled = isMixed;
    if (isMixed && select.value === OWN) {
      select.value = 'full';
      isForced = true;
    } else if (!isMixed && isForced) {
      select.value = OWN;
      isForced = false;
    }
    return select.value;
  }

  function update(people, template) {
    const active = people.filter((row) => row.era_id === 'living');
    const isMixed = active.length !== people.length;
    const mode = chooseWhoPlays(isMixed);
    extras.hidden = mode === OWN;
    fill(seedHelp, SEED_DECIDES[template.id], TEXT.seedSame);
    samples.update(mode === OWN ? [] : active);
    fill(notes, mode === OWN ? h('p.field-help', null, TEXT.own)
      : [active.length > 0 && TEXT.condition[mode], TEXT.copies, isMixed && TEXT.others].filter(Boolean).map((text) => h('p.field-help', null, text)));
  }

  function read({ condition: mode, residents, learning, ...values }) {
    if (mode === OWN) return undefined;
    return { condition: mode, learning, snapshots: samples.read(residents, values) };
  }

  return { node, update, read, tell: () => (select.value === OWN ? TEXT.ownWill : TEXT.copyWill) };
}
