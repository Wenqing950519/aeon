// The picture on the first page and the one thing to do next: the way to a first result, then the latest choice.
import { avatar, button } from '../components.mjs';
import { icon } from '../icons.mjs';
import { confirmAction } from '../overlay.mjs';
import { h, timeAgo } from '../ui.mjs';
import { exploreButton } from './exploration.mjs';
import { canTake, lifeLink, lifeTitle } from './life-controls.mjs';
import { addResident } from './resident-form.mjs';
import { startExploration } from './life-start.mjs';

const TEXT = {
  label: '接下來',
  first: '第一次來？三步就看得到結果',
  steps: ['加入居民', '讓 AI 幫他選一件事', '看他選了什麼'],
  done: '完成',
  add: '加一位居民',
  addFirst: '先把居民加入紀元一', addNote: '貼上名單或讀取檔案，核對後再加入。只想試一位，取個名字就可以。',
  choose: (name) => `讓 AI 幫${name}選一件事`, chooseNote: '用你平常的聊天 AI 就行：複製一段話貼過去，再把回答貼回來，不用另外設定。', begin: '開始',
  nobody: '還沒有居民', somebody: '居民都在等你的 AI', invite: '讓 AI 替他們選一件想做的事。選了什麼、為什麼，都會留在這裡。',
  chooseAny: '讓 AI 幫居民選', choice: '看這次的選擇', unclear: '這一步沒有得到結果，原來的問題還留著。',
  paused: '全部暫停中。按最上面的「恢復運作」才能繼續。',
  demo: '先看看示範', guide: '看使用說明',
  demoTitle: '載入示範資料？', demoAction: '載入', demoDone: '示範資料載入了。',
  demoText: ['會多出 6 位居民和 3 個世界，名字旁邊都寫著「示範」，讓你先看看用過之後的樣子。', '你自己加的東西不會被改到。看完可以到「設定」一次清掉。'],
};

async function showDemo(ctx, node) {
  if (!await confirmAction({ title: TEXT.demoTitle, text: TEXT.demoText, action: TEXT.demoAction })) return;
  await ctx.act(node, () => ctx.api.post('/aeon/seed-demo'), { done: TEXT.demoDone });
}

const demoButton = (ctx) => button(TEXT.demo, { onclick: (node) => showDemo(ctx, node) });
const addButtons = (ctx) => [
  button('匯入居民', { icon: 'upload', variant: 'primary', href: '#/residents?import=1' }),
  button(TEXT.add, { icon: 'add', onclick: () => addResident(ctx) }),
];
const chooseButton = (ctx, label, id) => button(label, { icon: 'start', variant: 'primary', onclick: () => startExploration(ctx, id) });

function stepList(now) {
  return h('ol.cover-steps', null, TEXT.steps.map((label, index) => h(`li${index < now ? '.is-done' : ''}`, { 'aria-current': index === now ? 'step' : null },
    h('span.cover-step', { 'aria-hidden': true }, index < now ? '✓' : index + 1), label, index < now && h('span.sr-only', null, `，${TEXT.done}`))));
}

// Nothing of the admin's own has happened yet. The last step is what the first two lead to.
function path(ctx, { residents: { latest: [someone] }, has_demo: hasDemo }) {
  return {
    kicker: TEXT.first,
    steps: stepList(someone ? 1 : 0),
    title: someone ? TEXT.choose(someone.name) : TEXT.addFirst,
    note: someone ? TEXT.chooseNote : TEXT.addNote,
    actions: [someone ? chooseButton(ctx, TEXT.begin, someone.resident_id) : addButtons(ctx), !hasDemo && demoButton(ctx), h('a.link', { href: '#/guide' }, TEXT.guide)],
  };
}

function latestChoice(ctx, row, only) {
  const { last, goal, open_question: question } = row;
  return {
    kicker: [avatar(row), h('span.clip', null, row.name, ' · ', lifeTitle(last)), timeAgo(last.at)],
    title: goal?.text || question || last.intent,
    note: last.outcome === 'ok' ? last.reason : TEXT.unclear,
    actions: [chooseButton(ctx, TEXT.chooseAny, only), h('a.link', { href: lifeLink(row) }, TEXT.choice)],
  };
}

export const firstGroup = (data) => !data.begun && !data.has_demo && data.residents.total > 1;

function story(ctx, data) {
  const { begun, residents: { total, latest } } = data;
  if (firstGroup(data)) return {
    kicker: '紀元一 · 創世紀',
    title: `讓 ${total} 位居民自己探索`,
    note: '選居民和時間，把接入說明交給 AI。居民可以自己找資料、邀請合作或休息，不必先給任務。',
    actions: [exploreButton(ctx), h('a.link', { href: '#/residents' }, '查看居民')],
  };
  if (!begun) return path(ctx, data);
  if (!total) return { title: TEXT.nobody, note: TEXT.addNote, actions: addButtons(ctx) };
  const only = total === 1 ? latest[0].resident_id : undefined;
  const chosen = latest.find((row) => row.last);
  if (chosen) return latestChoice(ctx, chosen, only);
  return { title: latest.some(canTake) ? TEXT.somebody : TEXT.choose(latest[0].name), note: TEXT.invite, actions: [chooseButton(ctx, TEXT.chooseAny, only)] };
}

export function cover(ctx, data) {
  const { kicker, steps, title, note, actions } = story(ctx, data);
  return h('section.life-cover', { 'aria-label': TEXT.label },
    h('div.life-atlas', { 'aria-hidden': true }, h('img', { src: 'islands/art/islands.webp', alt: '', fetchpriority: 'high' })),
    h('div.life-caption', null,
      kicker && h('div.life-kicker', null, kicker), steps,
      h('h2.clip-2', { title }, title), h('p.soft.clip-2', { title: note }, note),
      h('div.row', null, data.paused ? h('p.small', null, icon('pause'), TEXT.paused) : actions)));
}
