// 連線: every AI that may come in, and the ways to plug one in.
import { button, choice, emptyState, notice, pageFrame, panel, table } from '../components.mjs';
import { runAction } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { fill, h, timeAgo } from '../ui.mjs';
import { connectionState, describeScope, lastSeen, openConnection } from './connect-detail.mjs';
import { openInvite } from './connect-invite.mjs';
import { waysPanel } from './connect-recipes.mjs';
import { isOver } from './connect-words.mjs';

const TEXT = {
  title: '連線',
  add: '讓 AI 連進來',
  list: { open: '可以連進來的 AI', over: '已經連不進來的 AI' },
  open: '還能用', over: '已失效', show: '顯示哪些連線',
  name: '名稱', scope: '可以做什麼', status: '狀態', seen: '最近連上', tool: '自報的工具與模型', work: '做了多少', expires: '到期', ended: '何時失效',
  none: { open: '目前沒有能用的連線。', over: '沒有失效的連線。' },
  start: {
    connect: ['讓 AI 自己連進來', '適合會執行指令，或能加 MCP 連線的 AI 工具。設定一次，之後叫它一聲，它就自己領事情做。'],
    paste: ['用聊天 AI 貼一次', '手機或網頁上的聊天 AI 都可以，不用設定。把一段話貼給它，再把回答貼回來。'],
  },
  residents: '替居民選一件事', tasks: '看等著的任務',
  nobody: '這裡還沒有居民。先加一位，AI 接上之後才有事做。', addResident: '加一位居民',
};
let shown = 'open';

async function load({ api, signal }) {
  const [{ keys }, { recipes }] = await Promise.all([api.get('/keys', { signal }), api.get('/recipes', { signal })]);
  const nobody = !isResearch && !keys.length && (await api.get('/overview', { signal })).counts.residents === 0;
  return { connections: keys, recipes, nobody };
}

const twoLines = (first, second, kind = 'span') => h('div.connect-name', null, h(`${kind}.clip`, { title: first }, first), second && h('span.clip.quiet', { title: second }, second));

const workOf = ({ tasks_done: tasks, steps_used: used, step_limit: limit }) => (used == null ? `${tasks} 件任務` : `選了 ${used} 次${limit ? `，最多 ${limit} 次` : ''}`);

const COLUMNS = [
  { label: TEXT.name, cell: ({ label, client_hint: hint }) => twoLines(label, hint, 'strong') },
  { label: TEXT.scope, cell: ({ scope }) => describeScope(scope) },
  { label: TEXT.status, cell: connectionState },
  { label: TEXT.seen, cell: ({ last_seen: at }) => lastSeen(at) },
  { label: TEXT.tool, cell: ({ last_client: client, last_model: model }) => (client || model) && twoLines(client ?? model, client && model) },
  { label: TEXT.work, cell: workOf },
];
const LAST = {
  open: { label: TEXT.expires, cell: ({ expires_at: at }) => timeAgo(at) },
  over: { label: TEXT.ended, cell: ({ status, revoked_at: revoked, expires_at: at }) => ['expired', 'revoked'].includes(status) && timeAgo(revoked ?? at) },
};

// Somebody has to live here before an AI is of any use, so an empty AEON sends the admin there first.
const waysToStart = (invite, nobody) => h('div.stack', null,
  nobody && notice({ text: TEXT.nobody, action: button(TEXT.addResident, { small: true, variant: 'primary', href: '#/residents?new=1' }) }),
  h('div.connect-start', null,
    h('section', null, h('h2', null, TEXT.start.connect[0]), h('p.soft', null, TEXT.start.connect[1]), button(TEXT.add, { icon: 'connect', variant: nobody ? undefined : 'primary', onclick: invite })),
    h('section', null, h('h2', null, TEXT.start.paste[0]), h('p.soft', null, TEXT.start.paste[1]),
      h('div.row', null, !isResearch && button(TEXT.residents, { href: '#/residents' }), button(TEXT.tasks, { href: '#/tasks' })))));

function listPanel(ctx, connections, redraw) {
  const groups = { open: connections.filter((key) => !isOver(key)), over: connections.filter(isOver) };
  const items = groups[shown];
  const options = Object.entries(groups).map(([value, members]) => ({ value, label: `${TEXT[value]} ${members.length}` }));
  return panel({
    title: TEXT.list[shown],
    tools: [choice({ label: TEXT.show, options, value: shown, onChange: (value) => { shown = value; redraw(); } })],
    body: items.length ? table({ label: TEXT.list[shown], columns: [...COLUMNS, LAST[shown]], rows: items, onOpen: (key) => openConnection(ctx, key) }) : emptyState({ text: TEXT.none[shown] }),
  });
}

// The button on top is for one more connection. The first one starts from the choice in the middle of the page.
function draw(ctx, { connections, recipes, nobody }, add) {
  const slot = h('div.connect-list');
  const redraw = () => fill(slot, connections.length ? listPanel(ctx, connections, redraw) : waysToStart(() => add.click(), nobody));
  add.hidden = !connections.length;
  redraw();
  return h('div.connect', null, slot, waysPanel(recipes));
}

// One connection, from a page that speaks about it. It may be gone by now.
async function show(ctx, id) {
  const { keys } = await ctx.api.get('/keys', { signal: ctx.signal });
  const key = keys.find((item) => item.id === id);
  if (key) await openConnection(ctx, key);
}

export default {
  id: 'connect',
  route: '/connect',
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'connect' },
  styles: 'connect',
  render(ctx) {
    const invite = (node, hints) => runAction(node, () => openInvite(ctx, hints));
    const add = button(TEXT.add, { icon: 'connect', variant: 'primary', onclick: (node) => invite(node) });
    const { new: isNew, open, world, life, resident, steps } = ctx.query;
    if (isNew || open) ctx.setQuery({ new: null, open: null, world: null, life: null, resident: null, steps: null });
    if (isNew) invite(add, { world, life, resident, steps });
    if (open) runAction(add, () => show(ctx, open));
    return pageFrame({ title: TEXT.title, actions: [add], body: ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data, add) }) });
  },
};
