// 首頁: what AEON is, what to begin with, what waits for the admin, and what happened since the last visit.
// It shows what is already written down. Looking in never starts or renews a visit of an AI.
import { button, pageFrame } from '../components.mjs';
import { icon } from '../icons.mjs';
import { isResearch } from '../space.mjs';
import { h } from '../ui.mjs';
import { explorationActions } from './exploration.mjs';
import { cover, firstGroup } from './home-cover.mjs';
import { newsPanel, residentsPanel } from './home-news.mjs';
import { researchHome } from './home-research.mjs';
import { waiting } from './home-waiting.mjs';
import library from './library.mjs';
import { startExploration } from './life-start.mjs';

const TEXT = {
  title: '首頁',
  what: '紀元是一群 AI 角色生活和做事的地方。他們叫做居民，有名字、個性和記憶，由你平常用的 AI 替他們做決定。',
  wish: '你想做什麼？',
};

const WISHES = [
  { icon: 'resident', tone: 'resident', title: '讓居民自己過日子', text: '他們挑自己想做的事，你看他們選了什麼、為什麼。', start: true, href: '#/residents?new=1' },
  { icon: 'world', tone: 'world', title: '讓幾位居民在同一個世界互動', text: '例如貨不夠分的市集，看大家怎麼商量、誰買得到。', href: '#/worlds?new=1' },
  { icon: 'task', tone: 'task', title: '交辦一件事給 AI', text: '寫下要做什麼，做完的結果會交回這裡。', href: '#/tasks?new=1' },
  { icon: 'chart', tone: 'neutral', title: '比較有沒有過去的經驗', text: '同一位居民分成三份做一樣的事，看記憶會不會改變決定。', href: '#/lab?compare=1' },
];

function wishCard(ctx, { icon: name, tone, title, text, start, href }, canStart) {
  const inner = [h(`span.entity.t-${tone}`, null, icon(name)), h('strong', null, title), h('span.small.soft', null, text)];
  const focus = { 'data-focus': `wish-${name}` };
  return h('li', null, start && canStart ? h('button.home-wish', { ...focus, type: 'button', onclick: () => startExploration(ctx) }, inner) : h('a.home-wish', { ...focus, href }, inner));
}

const wishes = (ctx, { residents: { total }, paused }) => h('section', { 'aria-labelledby': 'wishes' },
  h('h2', { id: 'wishes' }, TEXT.wish),
  h('ul.home-wishes', null, WISHES.map((wish) => wishCard(ctx, wish, total > 0 && !paused))));

async function load(ctx) {
  const [home, overview] = await Promise.all([ctx.api.get('/home'), ctx.readOverview()]);
  return { ...home, has_demo: overview.has_demo, counts: overview.counts };
}

function draw(ctx, data, state) {
  const list = waiting(ctx, data, state);
  const hasNews = data.residents.total > 0 || data.recent.length > 0;
  const actions = explorationActions(ctx, data.residents.total > 0 && !firstGroup(data));
  if (!isResearch) actions.push(button(library.title, { icon: library.nav.icon, href: `#${library.route}` }));
  const page = pageFrame({
    title: TEXT.title, actions,
    body: isResearch ? researchHome(data, list) : h('div.home', null,
      h('p.home-what.soft', null, TEXT.what),
      h(`div.home-top${list ? '.has-waiting' : ''}`, null, cover(ctx, data), list),
      wishes(ctx, data),
      hasNews && h('div.home-news', null, data.residents.total > 0 && residentsPanel(ctx, data), newsPanel(data))),
  });
  if (ctx.query.see && list) {
    ctx.setQuery({ see: null });
    queueMicrotask(() => { list.scrollIntoView({ block: 'nearest' }); list.querySelector('h2').focus(); });
  }
  return page;
}

export default {
  id: 'overview', route: '/overview', title: TEXT.title, nav: { label: TEXT.title, icon: 'overview' }, styles: 'life',
  render(ctx) {
    const state = { showsAll: false };
    return ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data, state) });
  },
};
