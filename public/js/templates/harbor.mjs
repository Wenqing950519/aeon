// Harbor market: who wanted what this round, who got it, and who is waiting or resting.
import { describeAction, topicName } from '../activity.mjs';
import { avatar, emptyState, iconButton, mark, panel, person, residentColor, rows, table, tabs } from '../components.mjs';
import { icon } from '../icons.mjs';
import { barChart } from '../plots.mjs';
import { fill, formatNumber, h } from '../ui.mjs';
import { PERSON_STATUS, WORLD_STATUS } from '../words.mjs';

const TEXT = {
  round: (round) => `第 ${round} 回合`,
  title: (round, isSettled) => `第 ${round} 回合${isSettled ? '誰買到了' : '誰想買'}`,
  before: '看前一回合',
  after: '看後一回合',
  columns: { order: '先買順序', person: '居民', deed: '這回合做了什麼', goods: '手上的貨', balance: '點數' },
  order: (order) => (order === 1 ? '最先買' : `第 ${order}`),
  bought: (got, want) => (got === want ? `買到 ${got}` : `想買 ${want}，買到 ${got}`),
  unfilled: (want) => `想買 ${want}，沒買到`,
  pending: (want) => `想買 ${want}，等結算`,
  conflict: '，被別人搶先了',
  summary: { supply: '供貨', demand: '想買', filled: '買到', waiting: '還沒決定', resting: '這回合休息', next: '下一回合行動' },
  chart: '每回合供貨、想買與買到',
  chartRecent: (count) => `最近 ${count} 回合供貨、想買與買到`,
  roundLabel: '回合',
  noChart: '第一回合結算後，這裡會畫出買賣的情況。',
  side: '往來',
  messages: '訊息',
  posts: '公告',
  objects: '公共物件',
  noMessages: '還沒有人傳訊息。',
  noPosts: '公告欄還是空的。',
  noObjects: '還沒有人放東西出來。',
  keeper: '保管',
  changes: (count) => `改過 ${count} 次`,
};

const RECENT = 12;
const MARKET_COLORS = ['var(--waiting)', 'var(--world)', 'var(--done)'];
const OBJECT_STATUS = {
  open: { mark: 'waiting', tone: 'waiting' },
  busy: { mark: 'running', tone: 'running' },
  done: { mark: 'done', tone: 'done' },
};

// What the admin is looking at, kept while the board redraws. No entry means the latest round.
const roundInView = new Map();
const tabInView = new Map();

// { round: { awake, decisions, forced, results, market } }
function readRounds(events) {
  const rounds = new Map();
  for (const { kind, round, data } of events) {
    if (kind === 'round_opened') rounds.set(round, { awake: data.awake, decisions: {}, forced: [] });
    const entry = rounds.get(round);
    if (!entry) continue;
    if (kind === 'decision') entry.decisions[data.seat] = data.action;
    if (kind === 'market_cleared') entry.market = data;
    if (kind === 'round_settled') Object.assign(entry, { results: data.results, forced: data.forced });
  }
  return rounds;
}

// The first place moves to the next resident every round.
function buyingOrder(rounds, round, seats) {
  const known = rounds.get(round)?.market?.priority;
  if (known) return known;
  const before = rounds.get(round - 1)?.market?.priority;
  return before ? [...before.slice(1), before[0]] : seats;
}

function goodsUntil(rounds, round, seat) {
  let sum = 0;
  for (const [number, { results }] of rounds) if (number <= round) sum += results?.[seat]?.fill?.quantity ?? 0;
  return sum;
}

function balanceUntil(board, round, seat) {
  const values = board.charts.find(({ id }) => id === 'balances')?.series.find((series) => series.seat === seat)?.values ?? [];
  return values[Math.min(round, values.length - 1)];
}

function residentRows({ detail, personOf }, rounds, round) {
  const entry = rounds.get(round) ?? { awake: [], decisions: {}, forced: [] };
  return buyingOrder(rounds, round, detail.people.map(({ seat }) => seat)).map((seat, index) => ({
    seat,
    who: personOf(seat),
    order: index + 1,
    isOpened: rounds.has(round),
    isAwake: entry.awake.includes(seat),
    isForced: entry.forced.includes(seat),
    isSettled: Boolean(entry.results),
    action: entry.decisions[seat],
    result: entry.results?.[seat],
    goods: goodsUntil(rounds, round, seat),
    balance: balanceUntil(detail.board, round, seat),
  }));
}

// ---- The table of residents ----

function boughtText({ action, result, isSettled }) {
  if (!isSettled) return TEXT.pending(action.quantity);
  return result?.fill ? TEXT.bought(result.fill.quantity, action.quantity) : TEXT.unfilled(action.quantity);
}

// The outline is what the resident wanted, the filled part is what arrived.
function buyCell(row, most) {
  const { action, result, who } = row;
  const style = { '--c': residentColor(who.color), '--want': action.quantity / most, '--got': (result?.fill?.quantity ?? 0) / action.quantity };
  return h('span.board-buy', null, h('i', { style, 'aria-hidden': true }), h('span', null, boughtText(row)));
}

function deedCell(row, most, people) {
  if (!row.isOpened) return mark(WORLD_STATUS.draft);
  if (row.isForced) return mark(PERSON_STATUS.skipped);
  if (row.action?.kind === 'buy') return buyCell(row, most);
  if (row.action) return h('span', null, describeAction(row.action, people), row.result?.outcome === 'conflict' && TEXT.conflict);
  return h('span.quiet', null, mark(row.isAwake ? PERSON_STATUS[row.who.round_status] ?? PERSON_STATUS.waiting : PERSON_STATUS.resting));
}

function residentTable(items, people) {
  const mostWanted = Math.max(1, ...items.map(({ action }) => action?.quantity ?? 0));
  const color = ({ who }) => residentColor(who.color);
  const { columns } = TEXT;
  return table({
    label: columns.person,
    rows: items,
    columns: [
      { label: columns.order, cell: ({ order }) => h(`span.${order === 1 ? 'strong' : 'quiet'}`, null, TEXT.order(order)) },
      { label: columns.person, cell: ({ who }) => person(who) },
      { label: columns.deed, cell: (row) => deedCell(row, mostWanted, people) },
      { label: columns.goods, bar: ({ goods }) => goods, color },
      { label: columns.balance, bar: ({ balance }) => balance, color },
    ],
  });
}

// next: who acts in the round after this one, when that is already known.
function summaryLine(items, supply, next) {
  const { summary } = TEXT;
  const add = (read) => items.reduce((sum, row) => sum + (read(row) ?? 0), 0);
  const list = (label, names) => {
    if (!names.length) return null;
    if (names.length <= 5) return h('span', null, `${label}：`, names.join('、'));
    return h('details', null, h('summary', null, `${label} ${formatNumber(names.length)} 位`), h('span', null, names.join('、')));
  };
  const named = (chosen) => chosen.map(({ who }) => who.name);
  const count = (label, value) => h('span', null, label, ' ', h('strong.num', null, formatNumber(value)));
  return h('div.board-summary', null,
    count(summary.supply, supply), count(summary.demand, add(({ action }) => action?.quantity)),
    items.some(({ isSettled }) => isSettled) && count(summary.filled, add(({ result }) => result?.fill?.quantity)),
    list(summary.waiting, named(items.filter((row) => row.isAwake && !row.action && !row.isSettled))),
    list(summary.resting, named(items.filter((row) => !row.isAwake))),
    list(summary.next, next));
}

function residentPanel(ctx, rounds) {
  const { world, detail } = ctx;
  const latest = Math.max(1, ...rounds.keys());
  const region = h('div.board-main');
  function show(wanted) {
    const round = Math.min(wanted ?? latest, latest);
    if (round === latest) roundInView.delete(world.id);
    else roundInView.set(world.id, round);
    const items = residentRows(ctx, rounds, round);
    const isLast = round === latest && items.some(({ isSettled }) => isSettled) && world.status !== 'finished';
    const next = isLast ? detail.board.next_to_act.map(({ name }) => name) : [];
    const step = (name, label, target, isPossible) => {
      const node = iconButton(name, label, { small: true, onclick: () => isPossible && show(target) });
      if (!isPossible) node.setAttribute('aria-disabled', 'true'); // not disabled: the keyboard would be lost on the first round
      return node;
    };
    fill(region, panel({
      title: TEXT.title(round, items.some(({ isSettled }) => isSettled)),
      tools: [step('back', TEXT.before, round - 1, round > 1), step('forward', TEXT.after, round + 1, round < latest)],
      body: [rounds.size > 0 && summaryLine(items, world.config.supply, next), residentTable(items, world.people)],
    }));
  }
  show(roundInView.get(world.id));
  return region;
}

// ---- Market chart and the lists beside it ----

function marketPanel({ detail }) {
  const spec = detail.board.charts.find(({ id }) => id === 'market');
  const isLong = spec.x.length > RECENT;
  const title = isLong ? TEXT.chartRecent(RECENT) : TEXT.chart;
  const chart = barChart({
    label: title,
    x: spec.x.slice(-RECENT),
    xLabel: TEXT.roundLabel,
    series: spec.series.map(({ name, values }, index) => ({ name, values: values.slice(-RECENT), color: MARKET_COLORS[index] })),
  });
  return panel({ title, body: chart ?? emptyState({ text: TEXT.noChart }) });
}

// Settled messages, newest first: [{ round, seat, action }]
const settledMessages = (rounds) => [...rounds]
  .filter(([, { results }]) => results)
  .flatMap(([round, { decisions }]) => Object.entries(decisions).filter(([, action]) => action.kind === 'message').map(([seat, action]) => ({ round, seat, action })))
  .reverse();

const roundNote = (round) => h('span.push.quiet.tiny', null, TEXT.round(round));
const listOr = (items, empty) => h('div.board-tab.scroll', { 'data-scroll': 'side' }, items.length ? rows(items, { tight: true }) : emptyState({ text: empty }));

function sidePanel({ world, detail, personOf }, rounds) {
  const messages = settledMessages(rounds);
  const { objects } = detail.board;
  const posts = detail.board.posts.toReversed();
  const drawMessage = ({ round, seat, action }) => h('div.small', null, person(personOf(seat)), h('span.board-arrow', null, icon('forward')), person(personOf(action.to)), h('span', null, topicName(action.topic)), roundNote(round));
  const drawPost = ({ round, seat, label }) => h('div.small', null, person(personOf(seat)), h('span', null, label), roundNote(round));
  const drawObject = ({ key, value, label, keeper, changes }) => h('div.small', null, h('span.clip.strong', null, key), mark({ label, ...OBJECT_STATUS[value] }),
    h('span.row', null, avatar(personOf(keeper.seat)), `${keeper.name}${TEXT.keeper}`), h('span.push.quiet.tiny', null, TEXT.changes(changes)));
  return tabs({
    label: TEXT.side,
    selected: tabInView.get(world.id),
    onSelect: (id) => tabInView.set(world.id, id),
    items: [
      { id: 'messages', label: TEXT.messages, count: messages.length, draw: () => listOr(messages.map(drawMessage), TEXT.noMessages) },
      { id: 'posts', label: TEXT.posts, count: posts.length, draw: () => listOr(posts.map(drawPost), TEXT.noPosts) },
      { id: 'objects', label: TEXT.objects, count: objects.length, draw: () => listOr(objects.map(drawObject), TEXT.noObjects) },
    ],
  });
}

export function drawHarbor(ctx) {
  const rounds = readRounds(ctx.events);
  return h('div.board-harbor', null, residentPanel(ctx, rounds), h('div.board-side', null, marketPanel(ctx), sidePanel(ctx, rounds)));
}
