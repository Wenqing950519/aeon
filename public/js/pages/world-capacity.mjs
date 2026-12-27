// How many residents of a world AI may work on at the same time. The others stay in the world and wait for their turn.
import { button } from '../components.mjs';
import { numberField, openForm } from '../forms.mjs';
import { h } from '../ui.mjs';

const TEXT = {
  label: '同時最多幾位', title: '改同時最多幾位', save: '儲存', saved: '改好了，從下一位開始算。',
  newHelp: '讓幾位居民同時由 AI 處理，其他人先等著。沒填就是不限。',
  help: '已經在處理的會先做完。這裡只管同時幾位，不會限制 AI 用掉多少費用。',
  now: (size, limit) => `${size} 位居民，同時最多 ${limit} 位由 AI 處理。`,
};

export function capacityField(size, value) {
  return numberField({
    name: 'parallelism', label: TEXT.label, min: 1, max: Math.max(1, size), value, optional: value == null,
    help: value == null ? TEXT.newHelp : TEXT.help,
  });
}

function openCapacity(ctx, { world, people }) {
  return openForm({
    title: TEXT.title, action: TEXT.save, done: TEXT.saved, width: 420,
    fields: [capacityField(people.length, world.limits.parallelism ?? people.length)],
    onSubmit: async (values) => {
      await ctx.api.post(`/worlds/${world.id}/parallelism`, values);
      await ctx.refresh();
    },
  });
}

export function worldCapacity(ctx, detail) {
  const { world, people } = detail;
  return h('div.world-capacity.row-wide', null, h('span', null, TEXT.now(people.length, world.limits.parallelism ?? people.length)),
    world.status !== 'finished' && people.length > 1 && button(TEXT.title, { small: true, onclick: () => openCapacity(ctx, detail) }));
}
