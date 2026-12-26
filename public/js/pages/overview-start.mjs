// The first-run path: four steps from an empty AEON to a running world.
import { button, pageFrame } from '../components.mjs';
import { icon } from '../icons.mjs';
import { h } from '../ui.mjs';

const TEXT = {
  title: '四步讓第一個世界動起來',
  done: '完成',
  demo: '想先看看完成的樣子？',
  guide: '看使用說明',
  loadDemo: '載入示範資料',
  loaded: '示範資料載入了。可以在設定頁一次清除。',
  started: '第一回合開始了。',
  steps: {
    resident: { title: '加居民', text: '給 AI 一個名字和個性。它會一直記得自己是誰。', action: '加一位居民' },
    world: { title: '開世界', text: '挑一個範本，讓居民住進去。', action: '開一個世界' },
    connect: { title: '接上 AI', text: '發一把鑰匙，貼到你平常用的 AI。', action: '發一把鑰匙' },
    round: { title: '開始第一回合', text: '每位居民做一個決定，你在這裡看結果。', action: '開始第一回合' },
  },
};

export const needsFirstRun = ({ counts, worlds }) => counts.residents === 0 || worlds.every(({ status }) => status === 'draft');

function readSteps({ counts, worlds }) {
  const draft = worlds.find(({ status }) => status === 'draft');
  return [
    { ...TEXT.steps.resident, icon: 'resident', isDone: counts.residents > 0, href: '#/residents?new=1' },
    { ...TEXT.steps.world, icon: 'world', isDone: counts.worlds > 0, href: '#/worlds?new=1' },
    { ...TEXT.steps.connect, icon: 'connect', isDone: counts.active_keys > 0, href: '#/connect?new=1' },
    { ...TEXT.steps.round, icon: 'start', isDone: worlds.some(({ round }) => round > 0), draft },
  ];
}

function stepAction(ctx, step, variant) {
  if (step.href) return button(step.action, { variant, href: step.href });
  return button(step.action, {
    variant, disabled: !step.draft,
    onclick: (node) => ctx.act(node, () => ctx.api.post(`/worlds/${step.draft.id}/start`), { done: TEXT.started }),
  });
}

// A key is not needed to carry tasks by hand, so a world that is ready can start before the third step is done.
function stepEnd(ctx, step, isNow) {
  if (isNow) return stepAction(ctx, step, 'primary');
  if (step.isDone) return h('span.quiet.small', null, TEXT.done);
  return step.draft && stepAction(ctx, step);
}

export function firstRun(ctx, overview) {
  const steps = readSteps(overview);
  const now = steps.findIndex(({ isDone }) => !isDone);
  const row = (step, index) => h(`li.step${step.isDone ? '.is-done' : ''}${index === now ? '.is-now' : ''}`, { 'aria-current': index === now ? 'step' : null },
    h('span.step-mark', null, icon(step.icon)),
    h('div.step-text', null, h('h2', null, step.title), h('p.soft', null, step.text)),
    stepEnd(ctx, step, index === now));
  return pageFrame({
    title: TEXT.title,
    body: h('div.start', null,
      h('ol.steps', null, steps.map(row)),
      h('p.start-demo', null,
        !overview.has_demo && [TEXT.demo, button(TEXT.loadDemo, { onclick: (node) => ctx.act(node, () => ctx.api.post('/aeon/seed-demo'), { done: TEXT.loaded }) })],
        h('a.link', { href: '#/guide' }, TEXT.guide))),
  });
}
