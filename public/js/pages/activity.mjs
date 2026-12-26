// 活動紀錄: who did what and when, in AEON and in every world, newest first.
import { segmentBar } from '../charts.mjs';
import { button, emptyState, entity, facts, filterSelect, pageFrame, table } from '../components.mjs';
import { aeonActivity, worldLog } from '../feeds.mjs';
import { openDrawer } from '../overlay.mjs';
import { formatMoment, formatNumber, h } from '../ui.mjs';
import { ACTOR, ACTOR_COLOR } from '../words.mjs';
import { factsOf, readLog, TEXT as WORDS } from './admin-activity.mjs';

const TEXT = {
  title: '活動紀錄',
  filters: { world: '在哪裡', who: '誰做的', kind: '哪一類' },
  everywhere: '所有地方',
  aeonOnly: '只看紀元',
  everyone: '所有人',
  steppedIn: '管理員介入',
  everything: '所有類別',
  share: '誰做的',
  shown: (shown, total) => (shown < total ? `最新 ${formatNumber(shown)} 筆，共 ${formatNumber(total)} 筆` : `共 ${formatNumber(total)} 筆`),
  older: '看更早的紀錄',
  nothing: '沒有符合的紀錄。',
  showAll: '看全部紀錄',
  columns: { at: '時間', what: '發生什麼', where: '在哪裡', who: '誰做的' },
  aeon: '紀元',
};

const STEP = 200;
const AEON = 'aeon';
const STEPPED_IN = 'stepped-in';

const isFrom = (who) => (entry) => !who || (who === STEPPED_IN ? entry.steppedIn : entry.who === who);

async function load(ctx, view) {
  const { world, who, kind } = ctx.query;
  const { worlds } = await ctx.readOverview();
  const wanted = worlds.filter(({ id }) => !world || id === world);
  const logs = await Promise.all([
    ...(!world || world === AEON ? [aeonActivity()] : []),
    ...wanted.map(worldLog),
  ]);
  const inPlace = logs.flatMap((log) => readLog(log).reverse()).filter(({ group }) => !kind || group === kind)
    .sort((left, right) => right.event.at.localeCompare(left.event.at));
  const matching = inPlace.filter(isFrom(who));
  return {
    total: matching.length,
    entries: matching.slice(0, view.limit),
    share: Object.keys(ACTOR).map((name) => ({ label: ACTOR[name], value: inPlace.filter((entry) => entry.who === name).length, color: ACTOR_COLOR[name] })),
  };
}

async function openEntry(ctx, entry) {
  const { rules } = entry.event.kind === 'rules_changed' ? await ctx.api.get('/rules') : { rules: [] };
  const names = Object.fromEntries(rules.map(({ id, label }) => [id, label]));
  openDrawer({ title: entry.text, width: 460, body: facts(factsOf(entry, names)) });
}

const whoCell = ({ by, steppedIn }) => (steppedIn ? h('strong.stepped-in', null, TEXT.steppedIn) : h('span.soft', null, by));

const COLUMNS = [
  { label: TEXT.columns.at, cell: ({ event }) => h('span.num.quiet', null, formatMoment(event.at)) },
  { label: TEXT.columns.what, cell: ({ about, text }) => h('span.row', null, entity(about), h('span.clip-2', null, text)) },
  { label: TEXT.columns.where, cell: ({ event }) => h('span.soft', null, event.world_name ?? TEXT.aeon) },
  { label: TEXT.columns.who, cell: whoCell },
];

function draw(ctx, view, change, { entries, total, share }) {
  if (!total) return emptyState({ text: TEXT.nothing, action: button(TEXT.showAll, { onclick: () => ctx.go('/activity', { all: 1 }) }) });
  return h('div.activity', null,
    h('div.activity-share', null, segmentBar(share, { label: TEXT.share }), h('span.small.quiet', null, TEXT.shown(entries.length, total))),
    table({ label: TEXT.title, columns: COLUMNS, rows: entries, onOpen: (entry) => openEntry(ctx, entry) }),
    entries.length < total && h('div', null, button(TEXT.older, { small: true, onclick: () => { view.limit += STEP; change(); } })));
}

function render(ctx) {
  const view = { limit: STEP };
  const region = ctx.live({ selector: 'div.whole', load: () => load(ctx, view), draw: (data) => draw(ctx, view, ctx.refresh, data) });
  const filter = (name, options) => filterSelect({
    label: TEXT.filters[name], options: options.map(([value, label]) => ({ value, label })), value: ctx.query[name],
    onChange: (value) => { ctx.setQuery({ [name]: value }); view.limit = STEP; ctx.refresh(); },
  });
  return pageFrame({
    title: TEXT.title,
    actions: [
      filter('world', [['', TEXT.everywhere], [AEON, TEXT.aeonOnly], ...(ctx.overview?.worlds ?? []).map(({ id, name }) => [id, name])]),
      filter('who', [['', TEXT.everyone], [STEPPED_IN, TEXT.steppedIn], ...Object.entries(ACTOR)]),
      filter('kind', [['', TEXT.everything], ...Object.entries(WORDS.groups)]),
    ],
    body: region,
  });
}

export default {
  id: 'activity',
  route: '/activity',
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'activity' },
  styles: 'admin',
  render,
};
