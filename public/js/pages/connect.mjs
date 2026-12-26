// 連線: every key as a connection, and the ways to plug an AI in.
import { button, choice, emptyState, mark, pageFrame, panel, table } from '../components.mjs';
import { runAction } from '../overlay.mjs';
import { h, timeAgo, UNKNOWN } from '../ui.mjs';
import { KEY_STATUS } from '../words.mjs';
import { describeScope, lastSeen, openConnection } from './connect-detail.mjs';
import { recipeStrip } from './connect-recipes.mjs';
import { openKeyWizard } from './connect-wizard.mjs';

const TEXT = {
  title: '連線',
  add: '發一把鑰匙',
  list: '接在紀元上的 AI',
  active: '可以使用', ended: '已失效', show: '顯示哪些鑰匙',
  name: '名稱', scope: '可以做什麼', seen: '最近連上', tool: '自報的工具與模型', noModel: '模型未知', work: '做完的任務', expires: '到期', status: '狀態',
  empty: '還沒有 AI 接上。發一把鑰匙，貼到你平常用的 AI，它就能來領任務。',
  noActive: '目前沒有可以使用的鑰匙。',
  noEnded: '沒有失效的鑰匙。',
};
let shown = 'active';

async function load({ api, signal }) {
  const [{ keys }, { recipes }] = await Promise.all([api.get('/keys', { signal }), api.get('/recipes', { signal })]);
  return { connections: keys, recipes };
}

const COLUMNS = [
  { label: TEXT.name, cell: ({ label, client_hint: hint }) => h('div.connect-name', null, h('span.clip.strong', null, label), hint && h('span.clip.quiet', null, hint)) },
  { label: TEXT.scope, cell: ({ scope }) => describeScope(scope) },
  { label: TEXT.seen, cell: ({ last_seen: at }) => lastSeen(at) },
  { label: TEXT.tool, cell: ({ last_client: client, last_model: model }) => h('div.connect-name', null, h('span.clip', { title: client }, client ?? UNKNOWN), h('span.clip.quiet', { title: model }, model ?? TEXT.noModel)) },
  { label: TEXT.work, bar: ({ tasks_done: done }) => done, tone: 'task' },
  { label: TEXT.expires, cell: ({ expires_at: at }) => timeAgo(at) },
  { label: TEXT.status, cell: ({ status }) => mark(KEY_STATUS[status]) },
];

// Tried on both the page's button and ?new=1, so a failure to load the choices is said in either case.
const startWizard = (ctx, node) => runAction(node, async () => {
  const { keys } = await ctx.api.get('/keys', { signal: ctx.signal });
  await openKeyWizard(ctx, keys.map(({ client_hint: hint }) => hint).filter(Boolean));
});

const addButton = (ctx, options) => button(TEXT.add, { icon: 'key', onclick: (node) => startWizard(ctx, node), ...options });

function listPanel(ctx, connections, redraw) {
  const groups = { active: connections.filter(({ status }) => status === 'active'), ended: connections.filter(({ status }) => status !== 'active') };
  const items = groups[shown];
  const nothing = () => {
    if (!connections.length) return emptyState({ text: TEXT.empty, action: addButton(ctx) });
    return shown === 'active' ? emptyState({ text: TEXT.noActive, action: addButton(ctx) }) : emptyState({ text: TEXT.noEnded });
  };
  const options = Object.entries(groups).map(([value, members]) => ({ value, label: `${TEXT[value]} ${members.length}` }));
  return panel({
    title: TEXT.list,
    tools: connections.length ? [choice({ label: TEXT.show, options, value: shown, onChange: (value) => { shown = value; redraw(); } })] : [],
    body: items.length ? table({ label: TEXT.list, columns: COLUMNS, rows: items, onOpen: (key) => openConnection(ctx, key) }) : nothing(),
  });
}

function draw(ctx, { connections, recipes }) {
  const slot = h('div.connect-list');
  const redraw = () => slot.replaceChildren(listPanel(ctx, connections, redraw));
  redraw();
  return h('div.connect', null, slot, recipeStrip(recipes));
}

export default {
  id: 'connect',
  route: '/connect',
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'connect' },
  styles: 'connect',
  render(ctx) {
    const add = addButton(ctx, { variant: 'primary' });
    if (ctx.query.new) {
      ctx.setQuery({ new: null });
      startWizard(ctx, add);
    }
    return pageFrame({ title: TEXT.title, actions: [add], body: ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) }) });
  },
};
