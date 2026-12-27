// What the AI receives, laid out for a person: the situation, the possible moves, the resident and the world.
import { describeAction, topicName, withNames } from '../activity.mjs';
import { emptyState, facts, panel, person, rows, tabs } from '../components.mjs';
import { formatNumber, h } from '../ui.mjs';
import { MEMORY_KIND, SHOP_REFUSAL } from '../words.mjs';

const TEXT = {
  open: 'AI 會收到什麼',
  closed: 'AI 收到了什麼',
  comparison: '任務開出時的內容，僅供比對。無法確認 AI 看過哪一份。',
  tabs: { brief: '要做的事', view: '看得到的情況', actions: '可以做的事', resident: '居民', world: '世界' },
  brief: '要做什麼', deliverable: '要交回什麼',
  name: '名字', persona: '個性', role: '角色', values: '在意什麼', boundaries: '底線', memory: '記憶', noMemory: '還沒有記憶。',
  worldName: '世界', template: '範本', purpose: '目的', guidelines: '守則', round: '回合', rounds: (round, max) => `第 ${round} 回合，最多 ${max} 回合`,
  steps: '前面做過的步驟',
  nothing: '目前沒有特別的情況。',
  notKept: '這件任務沒有留下當時的內容。',
};

const FIELD = {
  question: '問題', options: '可選項目', recommendations: '上一回合的推薦', citation_required: '引用來源', sharing: '公開推薦',
  setting: '情境', your_role: '扮演的角色', world_notes: '世界筆記', recent_narration: '前幾回合發生的事', your_outcomes: '只有自己知道的事', messages: '聽到的話',
  goal: '採購目標', budget_cap: '預算', remaining_budget: '還剩', steps_left: '還能做', quotes: '問到的報價', orders: '訂單',
  custom_catalog: '商品目錄', quote_ttl: '報價保留時間', topics: '私訊與公告主題',
  supply: '這回合供貨', price: '價格', account: '自己的點數', last_market: '上回合的市集', board: '公告欄', objects: '公共物件', notices: '收到的通知', schedule: '設好的提醒',
  intents: '每個人想做的事',
};

const points = (value) => `${formatNumber(value)} 點`;
const units = (value) => `${formatNumber(value)} 單位`;
const byRound = (entries, { names }) => entries.map(({ round, text }) => `第 ${round} 回合：${withNames(text, names)}`);

const NOTICES = {
  fill: ({ quantity, paid }) => `買到 ${units(quantity)}，付了 ${points(paid)}`,
  unfilled: () => '想買貨，但沒買到',
  conflict: ({ key }) => `「${key}」先被別人更動了，這次沒改成`,
  reminder: () => '自己設的提醒時間到了',
  board: () => '公告欄有新公告',
  message: ({ sender, topic }, { names, seat }) => `${names[sender]}${describeAction({ kind: 'message', to: seat, topic }, names)}`,
  handoff: ({ sender, key }, { names, seat }) => `${names[sender]}${describeAction({ kind: 'handoff', key, to: seat }, names)}`,
};

// How each part of the situation reads. A part missing here is left out of the page; the AI still gets it.
const VIEW = {
  question: String,
  options: (items) => items.map(({ id, name, description, price, source }) =>
    [name + '（' + id + '）', description, price != null && points(price), source && '資料來源為' + source].filter(Boolean).join('，')),
  recommendations: (list, { names }) => list.map(({ from, option, text }) => names[from] + '推薦「' + option + '」：' + text),
  citation_required: (value) => value ? '做出選擇時須引用一份資料' : '自願引用',
  sharing: (value) => value ? '下一回合其他居民可看見自己的公開推薦' : '各自作答',
  setting: String,
  your_role: String,
  goal: String,
  custom_catalog: () => '自訂商品',
  quote_ttl: (count) => `${count} 格`,
  topics: (entries) => entries.map(topicName),
  world_notes: (text, { names }) => withNames(text, names),
  recent_narration: byRound,
  your_outcomes: byRound,
  intents: (list, { names }) => list.map(({ name, role, intent }) => `${name}${role ? `（${role}）` : ''}：${describeAction(intent, names)}`),
  messages: (list, { names }) => list.map(({ from, to, text }) => `${names[from]}對${to ? names[to] : '大家'}說：「${text}」`),
  budget_cap: points,
  remaining_budget: points,
  steps_left: (count) => `${count} 步`,
  quotes: (list) => list.map(({ quantity, total }) => `${units(quantity)}，總價 ${points(total)}`),
  orders: (list) => list.map(({ quantity, total }) => `${units(quantity)}，總價 ${points(total)}`),
  supply: units,
  price: (value) => `每單位 ${points(value)}`,
  account: ({ balance, fills }) => `${points(balance)}，買到過 ${units(fills.reduce((sum, { quantity }) => sum + quantity, 0))}`,
  last_market: (list) => list.map(({ demand, supply, filled }) => `大家想買 ${units(demand)}，供貨 ${formatNumber(supply)}，成交 ${formatNumber(filled)}`),
  board: (list, { names }) => list.map(({ sender, topic }) => `${names[sender]}${describeAction({ kind: 'board', topic })}`),
  objects: (items, { names }) => Object.entries(items).map(([key, { owner, value }]) => `${names[owner]}${describeAction({ kind: 'object', key, value })}`),
  notices: (list, who) => list.map((notice) => NOTICES[notice.kind]?.(notice, who)).filter(Boolean),
  schedule: (list) => list.length > 0 && `${list.length} 個`,
};

const MOVES = {
  choose: ['選擇', '挑一個選項，說明選擇的原因。'],
  pass: ['先不動', '這回合什麼都不做。'],
  buy: ['買貨', '貨不夠分時，可能只買到一部分。'],
  message: ['傳訊息', '私下傳一個主題給另一位居民。'],
  board: ['貼公告', '讓所有人都看得到。'],
  object: ['設定公共物件', '新增一個，或更新自己保管的。'],
  handoff: ['交出公共物件', '把自己保管的交給另一位居民。'],
  schedule: ['設提醒', '過一段時間再行動。'],
  intent: ['說出想做的事', '用自己的話寫，也可以對大家或某個人說話。'],
  catalog: ['看商品目錄', '列出價格、手續費和庫存。'],
  quote: ['問報價', '取得一件商品的總價。'],
  commit: ['下單', '用問到的報價買下來。'],
  orders: ['查訂單', '看買了什麼、還剩多少預算。'],
  finish: ['結束採購', '說明買了什麼，或為什麼不買。'],
};

function stepOutcome({ ok, error, offers, total, remaining_budget: rest }) {
  if (!ok) return SHOP_REFUSAL[error] ?? SHOP_REFUSAL.other;
  if (offers) return `看到 ${offers.length} 件商品`;
  if (total != null) return rest == null ? `總價 ${points(total)}` : `成交，花了 ${points(total)}，還剩 ${points(rest)}`;
  return rest == null ? null : `還剩 ${points(rest)}`;
}

export const stepList = (steps, names) => h('ol.task-steps', null, steps.map(({ action, observation }) => h('li', null,
  describeAction(action, names), h('span.quiet', null, stepOutcome(observation)))));

const lines = (value) => (Array.isArray(value) ? h('ul.task-list', null, value.map((line) => h('li', null, line))) : value);
const blank = (value) => value == null || value === '' || value === false || value.length === 0;

function situation({ packet, names, task }) {
  const pairs = Object.entries(VIEW)
    .filter(([key]) => !blank(packet.view[key]))
    .map(([key, read]) => [FIELD[key], read(packet.view[key], { names, seat: task.seat })])
    .filter(([, value]) => !blank(value))
    .map(([label, value]) => [label, lines(value)]);
  if (packet.history?.length) pairs.push([TEXT.steps, stepList(packet.history, names)]);
  return pairs.length ? facts(pairs) : emptyState({ text: TEXT.nothing });
}

const moves = ({ packet }) => rows(packet.actions.map(({ kind }) => MOVES[kind]).filter(Boolean)
  .map(([name, about]) => h('div', null, h('span.strong.task-move', null, name), h('span.soft', null, about))), { tight: true });

function aboutResident({ packet: { you }, resident }) {
  const { core, memory } = you;
  const remembered = memory.items.map(({ text, kind }) => h('li', null, text, h('span.quiet', null, MEMORY_KIND[kind])));
  return facts([
    [TEXT.name, person({ name: you.name, color: resident?.color })],
    [TEXT.persona, you.persona],
    ...['role', 'values', 'boundaries'].map((key) => core[key] && [TEXT[key], core[key]]),
    [TEXT.memory, remembered.length ? h('ul.task-list', null, remembered) : TEXT.noMemory],
  ]);
}

const aboutWorld = ({ packet: { world }, world: now, task }) => facts([
  [TEXT.worldName, h('a.link', { href: `#/worlds/${world.id}` }, world.name)],
  [TEXT.template, now?.template_name],
  [TEXT.purpose, world.purpose],
  [TEXT.guidelines, world.guidelines],
  [TEXT.round, TEXT.rounds(task.round, world.max_rounds)],
]);

const aboutWork = ({ task }) => facts([[TEXT.brief, h('p.prose', null, task.brief)], [TEXT.deliverable, h('p.prose', null, task.deliverable)]]);

export function packetPanel(ctx, data) {
  const { task, packet } = data;
  const parts = {
    brief: task.kind === 'assignment' && aboutWork,
    view: packet?.view && situation,
    actions: packet?.actions && moves,
    resident: packet?.you && aboutResident,
    world: packet?.world && aboutWorld,
  };
  const items = Object.entries(parts).filter(([, draw]) => draw).map(([id, draw]) => ({
    id, label: TEXT.tabs[id], draw: () => h('div.task-packet', null, draw(data)),
  }));
  const closed = task.result?.comparison_only ? TEXT.comparison : TEXT.closed;
  const title = task.status === 'open' || task.status === 'claimed' ? TEXT.open : closed;
  if (!items.length) return panel({ title, body: emptyState({ text: TEXT.notKept }) });
  return panel({ title, body: tabs({ label: title, items, selected: ctx.query.tab, onSelect: (tab) => ctx.setQuery({ tab }) }) });
}
