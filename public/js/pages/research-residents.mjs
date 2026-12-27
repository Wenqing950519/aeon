import { avatar, emptyState } from '../components.mjs';
import { numberField, openForm, pickField } from '../forms.mjs';
import { menuButton, openDrawer, runAction, toast } from '../overlay.mjs';
import { fill, h } from '../ui.mjs';
import { addPeople } from './era-forms.mjs';
import { addResident } from './resident-form.mjs';

const MOST = 144;
const COPY = '複製日常居民';
const BLANK = '增加空白居民';
const ORIGINS = { blank: '空白居民', controlled: '可控居民', copy: '日常居民副本' };

export const residentOrigin = (kind) => ORIGINS[kind] ?? ORIGINS.controlled;

async function join(ctx, choices) {
  const { added } = await ctx.api.post('/space-people', choices);
  await ctx.refresh();
  toast(`加入了 ${added} 位居民。`);
}

const addBlank = (ctx) => openForm({
  title: BLANK, action: '增加',
  fields: [numberField({ name: 'count', label: '增加幾位', value: 1, min: 1, max: MOST, help: '從沒有個性、記憶和經歷開始。' })],
  onSubmit: ({ count }) => join(ctx, { kind: 'blank', count }),
});

function copyChoices(residents) {
  const options = residents.map((resident) => ({ value: resident.id, content: h('span.copy-person', null,
    avatar(resident), h('span', null, resident.name)) }));
  const choices = pickField({ name: 'ids', label: '選擇要複製的居民', multiple: true, options });
  const rows = [...choices.querySelectorAll('label')];
  const status = h('p.small.soft', { role: 'status' });
  const search = h('input.input', { type: 'search', 'aria-label': '搜尋居民名字', placeholder: '搜尋居民名字', oninput: update });
  function update() {
    const word = search.value.trim().toLowerCase();
    for (const [index, row] of rows.entries()) row.hidden = !residents[index].name.toLowerCase().includes(word);
    const count = rows.filter((row) => row.querySelector('input').checked).length;
    fill(status, rows.every((row) => row.hidden) ? `找不到符合的居民，已選 ${count} 位。` : `已選 ${count} 位，最多 ${MOST} 位。`);
  }
  choices.addEventListener('change', update);
  update();
  return h('div.copy-choices.stack', null, search, status, choices);
}

async function copyDaily(ctx) {
  const { residents } = await ctx.api.get('/space-people/daily', { signal: ctx.signal });
  if (ctx.signal.aborted) return;
  const active = residents.filter(({ status }) => status === 'active');
  if (!active.length) return openDrawer({ title: COPY, body: emptyState({ title: '日常紀元目前沒有可複製的居民' }) });
  return openForm({
    kind: 'drawer', width: 480, title: COPY, action: '複製選取的居民',
    fields: [h('p.soft', null, '副本會帶入加入時設定的個性、仍保留的起始記憶，以及偏好和興趣的統計。'), copyChoices(active)],
    onSubmit: ({ ids = [] }) => {
      if (!ids.length || ids.length > MOST) throw new Error(`請選 1 到 ${MOST} 位居民。`);
      return join(ctx, { kind: 'copy', ids });
    },
  });
}

export function researchAdd(ctx, era) {
  return menuButton('加入居民', [
    { label: BLANK, icon: 'add', run: () => addBlank(ctx) },
    { label: '加一位可控居民', icon: 'resident', run: () => addResident(ctx) },
    { label: '貼上名單', icon: 'upload', run: () => addPeople(ctx, era) },
    { label: COPY, icon: 'copy', run: (node) => runAction(node, () => copyDaily(ctx)) },
  ], { variant: 'primary', icon: 'add' });
}
