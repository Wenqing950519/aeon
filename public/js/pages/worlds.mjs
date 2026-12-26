// 世界: every world, how far it is, and the form that opens a new one.
import { miniBars, segmentBar } from '../charts.mjs';
import { button, choice, emptyState, mark, meter, pageFrame, panel, table, tile, tiles } from '../components.mjs';
import { worldLog } from '../feeds.mjs';
import { isEpisode, outcomeLegend, progressTrack, readProgress, worldState } from '../rounds.mjs';
import { formatNumber, h } from '../ui.mjs';
import { WORLD_STATUS } from '../words.mjs';
import { openCreateWorld } from './world-create.mjs';

const TEXT = {
  title: '世界', add: '開一個世界', list: '所有世界',
  empty: '還沒有世界', emptyText: '挑一個範本，選幾位居民，就可以開始。', nothing: '這一類目前沒有世界。', showAll: '看全部',
  total: '世界', countUnit: '個', needsYou: '等你處理', waiting: '等 AI 交', waitingUnit: '件',
  filter: '篩選世界', all: '全部', going: '還沒結束', over: '已結束',
  name: '名稱', purpose: '目的', state: '狀態', round: '回合', decided: '這回合已交', chart: '每回合的決定',
  ofRounds: (now, limit) => `${now} / ${limit}`, single: '不分回合', notYet: '還沒開始',
  waitingChart: '每個世界還沒交的任務',
};
const TRACK_HEIGHT = 34;
const STATUS_COLOR = { running: 'var(--running)', paused: 'var(--amber-mark)', limit_reached: 'var(--outline)', draft: 'var(--line-2)', finished: 'var(--done)' };
const FILTERS = {
  all: () => true,
  going: ({ status }) => status !== 'finished',
  over: ({ status }) => status === 'finished',
};

const isStopped = ({ status, round_status: round }) => status === 'running' && round !== 'collecting';
const needsYou = (world) => ['draft', 'paused', 'limit_reached'].includes(world.status) || isStopped(world);

async function load({ api }) {
  const { worlds } = await api.get('/worlds');
  return Promise.all(worlds.map(async (world) => ({ ...world, progress: readProgress(world, await worldLog(world)) })));
}

function summary(worlds) {
  const waiting = worlds.filter(({ waiting: open }) => open > 0);
  const stopped = worlds.filter(needsYou);
  const names = stopped.map(({ name }) => name).join('、');
  const byStatus = Object.keys(STATUS_COLOR).map((status) => ({ label: WORLD_STATUS[status].label, color: STATUS_COLOR[status], value: worlds.filter((world) => world.status === status).length }));
  return tiles(
    tile({ label: TEXT.total, about: 'world', value: worlds.length, unit: TEXT.countUnit, chart: segmentBar(byStatus, { label: TEXT.total }), span: 2.4 }),
    tile({ label: TEXT.needsYou, value: stopped.length, unit: TEXT.countUnit, chart: h('span.small.soft.clip', { title: names }, names), span: 1.2 }),
    tile({
      label: TEXT.waiting, about: 'task', href: '#/tasks', value: waiting.reduce((sum, world) => sum + world.waiting, 0), unit: TEXT.waitingUnit,
      chart: waiting.length > 0 && miniBars(waiting.map(({ name, waiting: value }) => ({ label: name, value, color: 'var(--task)' })), { label: TEXT.waitingChart, unit: ` ${TEXT.waitingUnit}` }),
    }),
  );
}

function decidedCell({ round, progress: { done, all } }) {
  if (!round || !all) return h('span.quiet', null, TEXT.notYet);
  const text = `${formatNumber(done)} / ${formatNumber(all)}`;
  return h('span.share', null, meter(done, all, { text, tone: 'done' }), h('span.num', null, text));
}

const columns = [
  { label: TEXT.name, cell: (world) => h('a.world-name', { href: `#/worlds/${world.id}`, tabindex: -1 }, h('span.strong.clip', null, world.name), h('span.tiny.quiet', null, world.template_name)) },
  { label: TEXT.purpose, cell: (world) => h('span.clip-2.soft', { title: world.purpose }, world.purpose) },
  { label: TEXT.state, cell: (world) => mark(worldState(world)) },
  { label: TEXT.round, cell: (world) => (isEpisode(world) ? h('span.quiet.nowrap', null, TEXT.single) : h('span.num.nowrap', null, TEXT.ofRounds(world.round, world.limits.max_rounds))) },
  { label: TEXT.decided, cell: decidedCell },
  { label: TEXT.chart, cell: (world) => progressTrack(world, world.progress, TRACK_HEIGHT) },
];

function drawList(ctx, worlds) {
  const shown = ctx.query.show in FILTERS ? ctx.query.show : 'all';
  const holder = h('div.worlds-table');
  const show = (filter) => {
    const picked = worlds.filter(FILTERS[filter]);
    holder.replaceChildren(picked.length
      ? table({ label: TEXT.list, columns, rows: picked, onOpen: ({ id }) => ctx.go(`/worlds/${id}`) })
      : emptyState({ text: TEXT.nothing, action: button(TEXT.showAll, { onclick: () => ctx.go('/worlds', { show: 'all' }) }) }));
  };
  const filter = choice({
    label: TEXT.filter, value: shown, options: Object.keys(FILTERS).map((value) => ({ value, label: TEXT[value] })),
    onChange: (value) => { ctx.setQuery({ show: value === 'all' ? null : value }); show(value); },
  });
  show(shown);
  return panel({ title: TEXT.list, tools: [outcomeLegend(), filter], body: holder });
}

function draw(ctx, worlds) {
  const add = () => button(TEXT.add, { icon: 'add', variant: 'primary', onclick: (node) => ctx.act(node, () => openCreateWorld(ctx)) });
  if (!worlds.length) return pageFrame({ title: TEXT.title, body: emptyState({ page: true, title: TEXT.empty, text: TEXT.emptyText, action: add() }) });
  return pageFrame({ title: TEXT.title, actions: [add()], body: h('div.worlds', null, summary(worlds), drawList(ctx, worlds)) });
}

export default {
  id: 'worlds',
  route: '/worlds',
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'world' },
  styles: 'worlds',
  async render(ctx) {
    if (ctx.query.new) {
      ctx.setQuery({ new: null });
      await openCreateWorld(ctx);
    }
    return ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (worlds) => draw(ctx, worlds) });
  },
};
