// Comparisons of one resident with and without the past: who to compare, and the latest ones of everybody.
import { avatar, button, emptyState, mark, panel } from '../components.mjs';
import { openForm, pickField } from '../forms.mjs';
import { confirmAction, runAction } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { formatNumber, h, timeAgo } from '../ui.mjs';
import { CONDITION, WORLD_STATUS } from '../words.mjs';
import { startExploration } from './life-start.mjs';

const TEXT = {
  title: '比較過的居民', action: '比較有沒有過去的經驗',
  who: '要比較哪一位？', next: '下一步', whoHelp: '同一位居民會分成三份副本做一樣的事：帶著完整經歷、拿掉偏好、只留名字和個性。本人不受影響。',
  resident: '居民', knows: ({ memories, steps, context }) => [memories && `${formatNumber(memories)} 條記憶`, steps ? `活動過 ${formatNumber(steps)} 步` : context].filter(Boolean).join(' · '),
  others: (count) => `另外 ${formatNumber(count)} 位還沒有可比較的經歷。`,
  tooEarly: '還沒有經驗可以比較', tooEarlyText: '居民要先做過幾次選擇，或記得一些事，才看得出過去有沒有影響。', choose: '讓 AI 幫居民選',
  empty: '還沒有做過比較。選一位有記憶或經歷的居民，看過去的經驗會不會改變決定。',
  nobody: '還沒有居民。先加一位，讓他做過一些事，才有經驗可以比較。', add: '加一位居民',
  memories: (count) => `${count} 條記憶`, done: '做完了', open: '看這次比較',
};

const pathOf = (id) => [`/residents/${id}`, { tab: 'lab' }];

// A copy can bring preferences and open questions but does not inherit a step count.
function experience(row) {
  if (row?.preferences?.length) return `${formatNumber(row.preferences.length)} 項偏好`;
  if (row?.open_question || row?.web_question || row?.next_options?.length) return '有過去的經歷';
  return '';
}

// Everybody, with how much past there is to take away.
async function readPeople(ctx) {
  const [{ residents }, life] = await Promise.all(['/residents', '/life'].map((path) => ctx.api.get(path, { signal: ctx.signal })));
  const past = new Map(life.residents.map((row) => [row.resident_id, row]));
  return residents.filter(({ status }) => status === 'active').map((resident) => {
    const row = past.get(resident.id);
    return { ...resident, memories: resident.memory_count, steps: row?.completed ?? 0, context: isResearch && experience(row) };
  });
}

export async function startCompare(ctx) {
  const people = await readPeople(ctx);
  if (!people.length) return ctx.go('/residents', { new: 1 });
  const able = people.filter(({ memories, steps, context }) => memories || steps || context).toSorted((left, right) => right.memories - left.memories || right.steps - left.steps);
  if (!able.length) {
    if (isResearch) {
      confirmAction({ title: TEXT.tooEarly, text: '選一位居民，在「記憶」裡加一條記憶，或從紀元一複製有經歷的居民，再回來比較。', action: '看居民' })
        .then((agreed) => agreed && ctx.go('/residents'));
    } else {
      confirmAction({ title: TEXT.tooEarly, text: TEXT.tooEarlyText, action: TEXT.choose }).then((agreed) => agreed && startExploration(ctx));
    }
    return null;
  }
  if (able.length === 1) return ctx.go(...pathOf(able[0].id));
  return openForm({
    title: TEXT.who, action: TEXT.next, width: 460,
    fields: [
      h('p.soft', null, TEXT.whoHelp),
      pickField({ name: 'resident', label: TEXT.resident, value: [able[0].id], options: able.map((resident) => ({
        value: resident.id, content: h('div.row.grow', null, avatar(resident), h('span.clip', null, resident.name), h('span.small.soft.push', null, TEXT.knows(resident))),
      })) }),
      people.length > able.length && h('p.small.soft', null, TEXT.others(people.length - able.length)),
    ],
    onSubmit: ({ resident }) => ctx.go(...pathOf(resident)),
  });
}

export const compareButton = (ctx) => button(TEXT.action, { variant: 'primary', icon: 'chart', onclick: (node) => runAction(node, () => startCompare(ctx)) });

function groupLine({ condition, memories, status, is_done: isDone, world_id: world }) {
  const state = isDone ? { ...WORLD_STATUS.finished, label: TEXT.done } : WORLD_STATUS[status];
  return h('li', null, h('a.link', { href: `#/worlds/${world}` }, CONDITION[condition]), h('span.small.soft', null, TEXT.memories(formatNumber(memories))), h('span.small', null, mark(state)));
}

function comparisonRow(item) {
  return h('li.lab-comparison', null,
    h('div.row-wide', null,
      h('div.row', null, avatar(item), h('a.strong.clip', { href: `#/residents/${item.resident_id}`, 'data-focus': item.id }, item.name), h('span.small.quiet', null, timeAgo(item.created_at))),
      button(TEXT.open, { small: true, href: `#/residents/${item.resident_id}?tab=lab` })),
    h('ul.lab-groups', null, item.groups.map(groupLine)));
}

export function comparisonsPanel({ comparisons }, { hasResidents }) {
  const nothing = hasResidents ? emptyState({ text: TEXT.empty }) : emptyState({ text: TEXT.nobody, action: button(TEXT.add, { icon: 'add', href: '#/residents?new=1' }) });
  return panel({ title: TEXT.title, body: comparisons.length ? h('ul', null, comparisons.map(comparisonRow)) : nothing });
}
