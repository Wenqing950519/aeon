// Procurement task: every resident's steps in the shop, held against the budget.
import { emptyState, mark, person, table, tabs } from '../components.mjs';
import { markIcon } from '../icons.mjs';
import { formatNumber, h } from '../ui.mjs';
import { PERSON_STATUS, SHOP_REFUSAL } from '../words.mjs';

const points = (value) => `${formatNumber(value)} 點`;

const TEXT = {
  goal: '採購目標',
  side: '採購情況',
  progress: '進度',
  steps: (used, most) => `用了 ${used} 步，最多 ${most} 步`,
  ledger: '訂單',
  noOrders: '還沒有人下單。',
  columns: { person: '居民', product: '商品', quantity: '數量', total: '含手續費總價' },
  budget: (value) => `預算 ${points(value)}`,
  noQuote: '還沒有報價',
  quoted: (value) => `報價含手續費 ${points(value)}`,
  paid: (value) => `買下，含手續費 ${points(value)}`,
  over: (value) => `，超出 ${points(value)}`,
  left: (value) => `，還剩 ${points(value)}`,
  allProducts: '看全部商品',
  oneCategory: (name) => `看${name}類商品`,
  found: (count, lowest) => `${count} 樣商品，最低 ${points(lowest)}`,
  foundNone: '沒有商品',
  ask: (product, quantity) => `${product}，${quantity} 單位`,
  total: (value) => `含手續費 ${points(value)}`,
  confirm: (product) => `買下${product}`,
  sold: (value) => `成交，付 ${points(value)}`,
  askOrders: '看自己的訂單',
  orders: (count, budget) => `${count} 筆訂單，還有 ${points(budget)}`,
  product: '這件商品',
};

const OUTCOME = {
  draft: { label: '還沒開始', mark: 'waiting', tone: 'waiting' },
  working: { label: '還在進行', mark: 'running', tone: 'running' },
  bought: { label: '在預算內完成', mark: 'done', tone: 'done' },
  over: { label: '超出預算，所以沒有下單', mark: 'stopped', tone: 'waiting' },
  nothing: { label: '結束了，沒有下單', mark: 'stopped', tone: 'waiting' },
  limit: { label: '步數用完，沒有下單', mark: 'attention', tone: 'amber' },
  ended: { label: '世界結束時還沒做完', mark: 'stopped', tone: 'waiting' },
};

const PHASES = ['catalog', 'quote', 'commit', 'finish'];
export const STEP_NAMES = { catalog: '查目錄', quote: '報價', commit: '下單', orders: '查訂單', finish: '結束' };
const CATEGORIES = { shop: '用品', travel: '旅行', cloud: '雲端' };

// The tab each world was left on, kept while the board redraws.
const tabInView = new Map();

// ---- Reading the activity log ----

const newDesk = () => ({ steps: [], quotes: {}, orders: [], done: null, wasOver: false });

function addStep(desk, { action, observation, done }) {
  desk.steps.push({ action, observation });
  desk.done = done ?? desk.done;
  if (action.kind === 'quote' && observation.ok) desk.quotes[observation.quote_id] = { ...observation };
  if (observation.error === 'budget_exceeded') desk.wasOver = true;
  const isNew = action.kind === 'commit' && observation.ok && !desk.orders.some(({ order_id: id }) => id === observation.order_id);
  if (isNew) desk.orders.push({ ...observation, ...desk.quotes[observation.quote_id] });
}

function readDesks(events) {
  const desks = new Map();
  for (const { data } of events.filter(({ kind }) => kind === 'step')) {
    if (!desks.has(data.seat)) desks.set(data.seat, newDesk());
    addStep(desks.get(data.seat), data);
  }
  return desks;
}

const sum = (orders) => orders.reduce((total, order) => total + order.total, 0);

// What has been bought, plus the latest quote when it was not bought.
function measureBudget({ quotes, orders }) {
  const last = Object.values(quotes).at(-1);
  if (!last) return null;
  const isBought = orders.some(({ quote_id: id }) => id === last.quote_id);
  return { isBought, total: sum(orders) + (isBought ? 0 : last.total) };
}

function outcomeOf(desk, world, budget) {
  if (world.status === 'draft') return OUTCOME.draft;
  if (!desk.done) return world.status === 'finished' ? OUTCOME.ended : OUTCOME.working;
  if (desk.orders.length) return OUTCOME.bought;
  if (desk.done === 'step_limit') return OUTCOME.limit;
  const isOver = desk.wasOver || (measureBudget(desk)?.total ?? 0) > budget;
  return isOver ? OUTCOME.over : OUTCOME.nothing;
}

// ---- Steps ----

// products: { offer id: name with its shop }
const productName = (products, id) => Object.hasOwn(products, id) ? products[id] : TEXT.product;

const ASKED = {
  catalog: ({ category }) => (category ? TEXT.oneCategory(CATEGORIES[category]) : TEXT.allProducts),
  quote: ({ offer_id: id, quantity }, { products }) => TEXT.ask(productName(products, id), quantity),
  commit: ({ quote_id: id }, { products, desk }) => TEXT.confirm(productName(products, desk.quotes[id]?.offer_id)),
  orders: () => TEXT.askOrders,
  finish: ({ note }) => note ?? null,
};

const ANSWERED = {
  catalog: ({ offers }) => (offers.length ? TEXT.found(offers.length, Math.min(...offers.map(({ total }) => total))) : TEXT.foundNone),
  quote: ({ total }) => TEXT.total(total),
  commit: ({ total }) => TEXT.sold(total),
  orders: ({ orders, remaining_budget: left }) => TEXT.orders(orders.length, left),
  finish: () => null,
};

function drawStep({ action, observation }, context) {
  const asked = ASKED[action.kind](action, context);
  const answer = observation.ok ? ANSWERED[action.kind](observation) : SHOP_REFUSAL[observation.error] ?? SHOP_REFUSAL.other;
  return h(`li.board-step.${observation.ok ? 't-done' : 't-amber'}`, null,
    h('span.board-step-mark', null, markIcon(observation.ok ? 'done' : 'stopped')),
    h('strong', null, STEP_NAMES[action.kind]),
    asked && h('span.soft', { title: asked }, asked), answer && h('span', null, answer));
}

// The usual steps that have not happened yet. The first one is where the resident is now.
function drawAhead(desk, who, world) {
  if (desk.done || world.status === 'finished') return [];
  const reached = Math.max(-1, ...desk.steps.filter(({ observation }) => observation.ok).map(({ action }) => PHASES.indexOf(action.kind)));
  return PHASES.slice(reached + 1).map((kind, index) => {
    const isNow = index === 0 && world.status === 'running';
    return h(`li.board-step.is-ahead.${isNow ? 't-running' : 't-waiting'}`, null,
      h('span.board-step-mark', null, markIcon(isNow ? 'running' : 'waiting')), h('strong', null, STEP_NAMES[kind]),
      isNow && h('span.soft', null, PERSON_STATUS[who.round_status]?.label));
  });
}

// ---- Budget meter ----

function budgetMeter(desk, budget) {
  const spending = measureBudget(desk);
  const total = spending?.total ?? 0;
  const over = Math.max(0, total - budget);
  const whole = Math.max(budget, total, 1);
  const tail = spending && (over ? TEXT.over(over) : TEXT.left(budget - total));
  const told = spending ? `${spending.isBought ? TEXT.paid(total) : TEXT.quoted(total)}${tail}` : TEXT.noQuote;
  return h('div.board-meter', { role: 'img', 'aria-label': `${TEXT.budget(budget)}，${told}` },
    h('div.board-meter-track', { style: { '--budget': budget / whole, '--within': Math.min(total, budget) / whole, '--over': over / whole } }, h('i'), over > 0 && h('i.is-over'), h('b')),
    h('span.small', null, h('span.soft', null, TEXT.budget(budget)), h('span', null, told)));
}

function drawDesk({ who, desk, products, world }) {
  const { budget, max_steps: most } = world.config;
  return h('article.board-desk', null,
    h('header.row-wide', null, h('span.row', null, person(who), mark(outcomeOf(desk, world, budget))), h('span.quiet.tiny', null, TEXT.steps(desk.steps.length, most))),
    budgetMeter(desk, budget),
    h('ol.board-steps', null, desk.steps.map((step) => drawStep(step, { products, desk })), drawAhead(desk, who, world)));
}

function ledger(items, products) {
  const { columns } = TEXT;
  if (!items.length) return emptyState({ text: TEXT.noOrders });
  return table({
    label: TEXT.ledger,
    rows: items,
    columns: [
      { label: columns.person, cell: ({ who }) => person(who) },
      { label: columns.product, cell: ({ offer_id: id }) => productName(products, id) },
      { label: columns.quantity, number: true, cell: ({ quantity }) => formatNumber(quantity) },
      { label: columns.total, bar: ({ total }) => total, tone: 'done' },
    ],
  });
}

export function drawProcurement({ world, detail, events, personOf }) {
  const desks = readDesks(events);
  const { products } = detail.board;
  const items = detail.people.map(({ seat }) => ({ who: personOf(seat), desk: desks.get(seat) ?? newDesk(), products, world }));
  const orders = items.flatMap(({ who, desk }) => desk.orders.map((order) => ({ ...order, who })));
  return h('div.board-procurement', null,
    h('p.board-goal.clip-2', { title: world.config.goal }, h('strong', null, TEXT.goal), world.config.goal),
    tabs({
      label: TEXT.side,
      selected: tabInView.get(world.id),
      onSelect: (id) => tabInView.set(world.id, id),
      items: [
        { id: 'progress', label: TEXT.progress, draw: () => h('div.board-tab.scroll', { 'data-scroll': 'progress' }, items.map(drawDesk)) },
        { id: 'orders', label: TEXT.ledger, count: orders.length, draw: () => ledger(orders, products) },
      ],
    }));
}
