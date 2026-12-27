// 世界: every world, how far it is, and the form that opens a new one.
import { miniBars, segmentBar } from '../charts.mjs';
import { button, choice, emptyState, mark, meter, pageFrame, panel, table, tile, tiles } from '../components.mjs';
import { isEpisode, outcomeLegend, progressTrack, worldState } from '../rounds.mjs';
import { formatNumber, h } from '../ui.mjs';
import { WORLD_STATUS } from '../words.mjs';
import { designButton } from './design-import.mjs';
import { listPager, turnTo } from './paging.mjs';
import { openCreateWorld } from './world-create.mjs';

const TEXT = {
  title: '世界', add: '開一個世界', list: '所有世界',
  empty: '還沒有世界', emptyText: '挑一個範本，選幾位居民，就可以開始。', nothing: '這一類目前沒有世界。', showAll: '看全部',
  total: '世界', countUnit: '個', needsYou: '等你處理', waiting: '等 AI 交', waitingUnit: '件',
  filter: '篩選世界', all: '全部', going: '還沒結束', over: '已結束',
  name: '名稱', purpose: '目的', state: '狀態', round: '回合', decided: '這回合已交', chart: '每回合的決定',
  ofRounds: (now, limit) => `${now} / ${limit}`, single: '不分回合', notYet: '還沒開始',
  waitingChart: '每個世界還沒交的任務', andMore: (names, count) => `${names} 等 ${count} 個`,
};
const TRACK_HEIGHT = 34;
const STATUS_COLOR = { running: 'var(--running)', paused: 'var(--amber-mark)', limit_reached: 'var(--outline)', draft: 'var(--line-2)', finished: 'var(--done)' };
const FILTERS = ['all', 'going', 'over'];

async function load({ api, query }) {
  const show = FILTERS.includes(query.show) ? query.show : 'all';
  return { show, ...await api.get('/worlds', { query: { show, from: query.from } }) };
}

const countAll = ({ by_status: counts }) => Object.values(counts).reduce((sum, count) => sum + count, 0);

function overall({ summary }) {
  const { by_status: counts, needs_you: stopped, waiting } = summary;
  const some = stopped.names.join('、');
  const names = stopped.count > stopped.names.length ? TEXT.andMore(some, formatNumber(stopped.count)) : some;
  const byStatus = Object.keys(STATUS_COLOR).map((status) => ({ label: WORLD_STATUS[status].label, color: STATUS_COLOR[status], value: counts[status] }));
  return tiles(
    tile({ label: TEXT.total, about: 'world', value: countAll(summary), unit: TEXT.countUnit, chart: segmentBar(byStatus, { label: TEXT.total }), span: 2.4 }),
    tile({ label: TEXT.needsYou, value: stopped.count, unit: TEXT.countUnit, chart: h('span.small.soft.clip', { title: names }, names), span: 1.2 }),
    tile({
      label: TEXT.waiting, about: 'task', href: '#/tasks', value: waiting.total, unit: TEXT.waitingUnit,
      chart: waiting.total > 0 && miniBars(waiting.worlds.map(({ name, waiting: value }) => ({ label: name, value, color: 'var(--task)' })), { label: TEXT.waitingChart, unit: ` ${TEXT.waitingUnit}` }),
    }),
  );
}

function decidedCell({ round, progress: { done, all } }) {
  if (!round || !all) return h('span.quiet', null, TEXT.notYet);
  const text = `${formatNumber(done)} / ${formatNumber(all)}`;
  return h('span.share', null, meter(done, all, { text, tone: 'done' }), h('span.num', null, text));
}

const columns = [
  { label: TEXT.name, cell: (world) => h('a.world-name', { href: `#/worlds/${world.id}`, tabindex: -1 }, h('span.strong.clip', null, world.name),
    h('span.tiny.quiet', null, world.research && '研究副本 · ', world.template_name),
    h('span.tiny.soft', null, `同住 ${world.residents} 位 · 同時最多 ${world.limits.parallelism ?? world.residents} 位`)) },
  { label: TEXT.purpose, cell: (world) => h('span.clip-2.soft', { title: world.purpose }, world.purpose) },
  { label: TEXT.state, cell: (world) => mark(worldState(world)) },
  { label: TEXT.round, cell: (world) => (isEpisode(world) ? h('span.quiet.nowrap', null, TEXT.single) : h('span.num.nowrap', null, TEXT.ofRounds(world.round, world.limits.max_rounds))) },
  { label: TEXT.decided, cell: decidedCell },
  { label: TEXT.chart, cell: (world) => progressTrack(world, { height: TRACK_HEIGHT }) },
];

function drawList(ctx, data) {
  const { worlds, show } = data;
  const pick = (value) => turnTo(ctx, { show: value === 'all' ? null : value, from: null });
  const filter = choice({ label: TEXT.filter, value: show, options: FILTERS.map((value) => ({ value, label: TEXT[value] })), onChange: pick });
  const list = worlds.length
    ? table({ label: TEXT.list, columns, rows: worlds, onOpen: ({ id }) => ctx.go(`/worlds/${id}`) })
    : emptyState({ text: TEXT.nothing, action: button(TEXT.showAll, { onclick: () => pick('all') }) });
  return panel({ title: TEXT.list, tools: [outcomeLegend(), filter, listPager(ctx, { name: 'from', label: TEXT.list, list: data, shown: worlds.length })], body: h('div.worlds-table', null, list) });
}

function draw(ctx, data) {
  const actions = [designButton(ctx), button(TEXT.add, { icon: 'add', variant: 'primary', onclick: (node) => ctx.act(node, () => openCreateWorld(ctx)) })];
  if (!countAll(data.summary)) return pageFrame({ title: TEXT.title, body: emptyState({ page: true, title: TEXT.empty, text: TEXT.emptyText, action: h('div.row', null, actions) }) });
  return pageFrame({ title: TEXT.title, actions, body: h('div.worlds', null, overall(data), drawList(ctx, data)) });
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
    return ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) });
  },
};
