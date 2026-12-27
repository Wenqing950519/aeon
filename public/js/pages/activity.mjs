// 活動紀錄: who did what and when, in AEON and in every world, newest first.
import { segmentBar } from '../charts.mjs';
import { button, emptyState, entity, facts, pageFrame, pager, table } from '../components.mjs';
import { openDrawer, runAction, toast } from '../overlay.mjs';
import { formatMoment, formatNumber, h } from '../ui.mjs';
import { ACTOR, ACTOR_COLOR } from '../words.mjs';
import { saveEntries } from './activity-file.mjs';
import { filters, readNames, STEPPED_IN, wantedIn } from './activity-filters.mjs';
import { factsOf, personIn, readEntry } from './admin-activity.mjs';
import { PAGE, turnTo } from './paging.mjs';

const TEXT = {
  title: '活動紀錄',
  download: '下載表格', about: '下載目前篩選出來的紀錄',
  share: '誰做的',
  total: (count) => `共 ${formatNumber(count)} 筆`,
  latest: (count) => `最近 ${formatNumber(count)} 筆`,
  waits: '這一頁停在你開始往前翻的時候。回到第一頁，就會看到剛發生的事。',
  nothing: '沒有符合的紀錄。',
  showAll: '看全部紀錄',
  onlyPerson: (name) => `只看${name}的紀錄`,
  onlyAi: (label) => `只看「${label}」做的事`,
  columns: { at: '時間', what: '發生什麼', where: '在哪裡', who: '誰做的' },
  aeon: '紀元',
};

const SHARE_OF = 1000; // the share is about this many entries at most

const load = ({ api, query }) => api.get('/activity', { query: { ...wantedIn(query), from: query.from } });

const ruleNames = async ({ api }) => Object.fromEntries((await api.get('/rules')).rules.map(({ id, label }) => [id, label]));

// From one entry to everything else about the same resident, or from the same AI.
function more(ctx, { event }, close) {
  const go = (query) => { close(); ctx.go('/activity', query); };
  const person = personIn(event);
  const key = event.actor.kind === 'key' && event.actor_label && event.actor.id;
  const ways = [
    person && ctx.query.resident !== person.id && button(TEXT.onlyPerson(person.name), { onclick: () => go({ resident: person.id }) }),
    key && ctx.query.key !== key && button(TEXT.onlyAi(event.actor_label), { onclick: () => go({ key }) }),
  ].filter(Boolean);
  return ways.length > 0 && ways;
}

async function openEntry(ctx, entry) {
  const names = entry.event.kind === 'rules_changed' ? await ruleNames(ctx) : {};
  openDrawer({ title: entry.text, width: 460, body: facts(factsOf(entry, names)), foot: ({ close }) => more(ctx, entry, close) });
}

const download = (ctx, node) => runAction(node, async () => toast(await saveEntries(ctx, await ruleNames(ctx))));

const whoCell = ({ by, event }) => (event.stepped_in ? h('strong.stepped-in', null, STEPPED_IN) : h('span.soft', null, by));

const COLUMNS = [
  { label: TEXT.columns.at, cell: ({ event }) => h('span.num.quiet', null, formatMoment(event.at)) },
  { label: TEXT.columns.what, cell: ({ about, text }) => h('span.row', null, entity(about), h('span.clip-2', null, text)) },
  { label: TEXT.columns.where, cell: ({ event }) => h('span.soft', null, event.world_name ?? TEXT.aeon) },
  { label: TEXT.columns.who, cell: whoCell },
];

// The first page keeps itself current. Older pages stay as they were when the admin left it, so that nothing is missed
// or shown twice while new entries come in.
const pages = (ctx, { entries, from, has_more: hasMore, until }) =>
  pager({ from, shown: entries.length, has_more: hasMore }, { size: PAGE, name: TEXT.title, onMove: (to) => turnTo(ctx, to ? { from: to, until } : { from: null, until: null }) });

// Of a single AI there is nothing to divide.
function shareOf({ share }, isOne) {
  const parts = Object.keys(ACTOR).map((who) => ({ label: ACTOR[who], value: share[who] ?? 0, color: ACTOR_COLOR[who] }));
  const count = parts.reduce((sum, { value }) => sum + value, 0);
  return h('div.activity-share', null, isOne ? h('span') : segmentBar(parts, { label: TEXT.share }), h('span.small.quiet', null, (count < SHARE_OF ? TEXT.total : TEXT.latest)(count)));
}

function draw(ctx, data) {
  const { entries, from } = data;
  if (!entries.length) return emptyState({ text: TEXT.nothing, action: button(TEXT.showAll, { onclick: () => ctx.go('/activity', { all: 1 }) }) });
  return h('div.activity', null, shareOf(data, Boolean(ctx.query.key)),
    table({ label: TEXT.title, columns: COLUMNS, rows: entries.map(readEntry), onOpen: (entry) => openEntry(ctx, entry) }),
    h('div.row-wide', null, h('span.small.quiet', null, from > 0 && TEXT.waits), pages(ctx, data)));
}

async function render(ctx) {
  const names = await readNames(ctx);
  const region = ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) });
  return pageFrame({
    title: TEXT.title,
    actions: [...filters(ctx, names), button(TEXT.download, { icon: 'download', title: TEXT.about, onclick: (node) => download(ctx, node) })],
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
