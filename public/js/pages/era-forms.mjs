// Lists of residents: starting one, adding to it, giving it another name, and taking people off it.
import { button, notice } from '../components.mjs';
import { saveFile } from '../files.mjs';
import { numberField, openForm, pickField, textField } from '../forms.mjs';
import { toast } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { h } from '../ui.mjs';
import { offerStart, pastePeople } from './people-paste.mjs';

const MOST = 200;
const title = (value) => textField({ name: 'name', label: '名單名稱', placeholder: '例如：港口實驗', max: 40, value });
const post = (ctx, era, op, data) => ctx.api.post(`/eras/${era.id}/${op}`, { ...data, version: era.version });
const quantity = () => numberField({ name: 'count', label: '增加幾位', value: 1, min: 1, max: MOST, help: '他們只有編號。每次放進世界，都從沒有個性、記憶和經歷開始。' });

const paste = (ctx, era) => pastePeople(ctx, era, async (profiles, batch) => {
  const { members } = await post(ctx, era, 'import', { batch, profiles });
  await ctx.refresh();
  if (era.kind === 'living' && !isResearch) offerStart(ctx, members);
  else toast(`加入了 ${members.length} 位。`);
});

const addBlank = (ctx, era) => openForm({
  title: '增加空白居民', action: '增加', done: '已增加。', fields: [quantity()],
  onSubmit: async ({ count }) => {
    await post(ctx, era, 'import', { count });
    await ctx.refresh();
  },
});

export const addPeople = (ctx, era) => (era.kind === 'blank' ? addBlank(ctx, era) : paste(ctx, era));

const KINDS = [
  ['profiles', '有名字和個性', '貼上名單就好。放進世界的是副本，本人留在名單裡。'],
  ['blank', '只有編號', '沒有名字、個性和記憶，適合要求每一位起點都相同的實驗。'],
];

export function newEra(ctx, path) {
  const count = quantity();
  const kinds = pickField({ name: 'kind', label: '裡面是什麼樣的居民', value: 'profiles', options: KINDS.map(([value, label, text]) => ({ value, content: h('span', null, h('strong', null, label), h('p.small.soft', null, text)) })) });
  const show = () => {
    const isBlank = kinds.querySelector('[value=blank]').checked;
    count.hidden = !isBlank;
    count.querySelector('input').disabled = !isBlank;
  };
  kinds.addEventListener('change', show);
  show();
  return openForm({
    kind: 'drawer', width: 480, title: '新增實驗用的名單', action: '建立',
    fields: [title(), kinds, count],
    onSubmit: async ({ name, kind, count: amount }) => {
      const { era } = await ctx.api.post('/eras', { name, kind, initial: amount ? { count: amount } : undefined });
      ctx.go(path, { era: era.id });
      if (kind === 'profiles') paste(ctx, era);
    },
  });
}

export function editEra(ctx, path, era, remove = false) {
  return openForm({
    title: remove ? `刪除「${era.name}」` : '重新命名', action: remove ? '刪除這份名單' : '儲存名稱', danger: remove, done: remove ? '已刪除。' : '已儲存。',
    fields: [remove && notice({ tone: 'amber', text: `名單和裡面的 ${era.count} 位居民會一起刪除，不能復原。已經開的世界不受影響。確定的話，請輸入「${era.name}」。` }), title(remove ? '' : era.name)],
    onSubmit: async (data) => {
      await post(ctx, era, remove ? 'delete' : 'rename', data);
      if (remove) ctx.go(path);
      else await ctx.refresh();
    },
  });
}

export function exportPeople(era, people) {
  const profiles = people.map(({ name, persona, core }) => ({ name, persona, core }));
  saveFile(`${era.name}.json`, era.kind === 'blank' ? { count: people.length } : { profiles });
}

const LEAVING = {
  living: { title: (count) => `讓 ${count} 位居民退休`, action: '確認退休', done: '他們退休了。', text: '退休之後不再活動，也不能放進新的世界，而且不能復原。他們的記憶和經歷會留著。還在沒結束的世界裡的人不能退休，那樣整批都不會變。' },
  others: { title: (count) => `移出 ${count} 位`, action: '移出名單', done: '已移出名單。', text: '他們會從這份名單消失，而且不能復原。已經開的世界不受影響。' },
};

export function extract(ctx, era, people, done) {
  const words = era.kind === 'living' ? LEAVING.living : LEAVING.others;
  return openForm({
    title: words.title(people.length), danger: true, action: words.action, done: words.done,
    fields: [notice({ tone: 'amber', text: words.text }), h('p.soft', null, people.map((person) => person.name).join('、')),
      h('div', null, button('先存一份名字和個性', { small: true, onclick: () => exportPeople(era, people) }))],
    onSubmit: async () => {
      await post(ctx, era, 'extract', { ids: people.map((person) => person.id) });
      done();
      await ctx.refresh();
    },
  });
}
