// How to plug an AI in: the ways on the page, one of them in a drawer, and the window that follows a new connection.
// Everything about a way is drawn from what the API returns, in its order.
import { button, copyField, mark, notice, panel } from '../components.mjs';
import { openDrawer, openOverlay } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { fill, h } from '../ui.mjs';
import { CONNECTION_STATE } from '../words.mjs';

const TEXT = {
  ways: '你的 AI 是哪一種？',
  promise: '哪一家的 AI 都可以。點一種來看怎麼接。',
  tools: '有專屬步驟的工具',
  later: '建立連線之後，這裡會有可以複製的內容。',
  invite: '讓 AI 連進來',
  title: (label) => `接上「${label}」`,
  pick: '先選你的 AI 是哪一種，再照步驟做。',
  waiting: '等你的 AI 接上…',
  go: '看它在做什麼',
  done: '完成',
  laterOn: '還沒貼完也可以先關掉。之後在「連線」打開它，按「重新拿代碼」。',
};

// The API lists the general ways first, then the products that have steps of their own.
const split = (recipes) => ({ general: recipes.filter(({ group }) => group === 'general'), tools: recipes.filter(({ group }) => group !== 'general') });

const stepBody = ({ text, copy, what, later }) => [h('p', null, text), copy && copyField(copy, { what }), later && h('p.recipe-later.small', null, TEXT.later)];

function stepList({ surface, steps, links, note }) {
  if (isResearch && surface === 'paste') {
    steps = [{ text: '打開一件等著的任務，複製畫面上準備好的那段話。' }, ...steps.slice(1)];
    links = links?.filter(({ href }) => href === '#/tasks');
  }
  return h('div.stack', null,
    h('ol.recipe-steps', null, steps.map((step) => h('li', null, stepBody(step)))),
    links && h('div.row', null, links.map(({ label, href }) => button(label, { href }))),
    note && notice({ text: note }));
}

// A way with links of its own starts there. All others begin with a connection.
export const openWay = (recipe) => openDrawer({
  title: recipe.title,
  width: 580,
  body: h('div.stack', null, h('p.soft', null, recipe.summary), stepList(recipe)),
  foot: !recipe.links && button(TEXT.invite, { variant: 'primary', icon: 'connect', href: '#/connect?new=1' }),
});

const opener = (selector, recipe, ...content) => h(selector, { type: 'button', 'data-focus': `recipe-${recipe.surface}`, onclick: () => openWay(recipe) }, content);

export function waysPanel(recipes) {
  const { general, tools } = split(recipes);
  return panel({
    title: TEXT.ways,
    tools: [h('span.small.soft', null, TEXT.promise)],
    body: [
      h('div.ways', null, general.map((recipe) => opener('button.way', recipe, h('strong', null, recipe.title), h('span', null, recipe.summary)))),
      tools.length > 0 && h('div.way-tools', null, h('span.quiet', null, TEXT.tools), tools.map((recipe) => opener('button.link', recipe, recipe.title))),
    ],
  });
}

// The kinds of AI on the left, the steps of the open one on the right. A narrow screen has a menu instead of the list.
function recipeBrowser(recipes, first) {
  const content = h('div.recipe-open.scroll', { tabindex: 0, role: 'region' });
  const heads = new Map();
  const menu = h('select.input.recipe-menu', { 'aria-label': TEXT.ways, onchange: () => open(recipes[menu.selectedIndex]) }, recipes.map(({ title }) => h('option', null, title)));
  function open(recipe) {
    menu.selectedIndex = recipes.indexOf(recipe);
    content.setAttribute('aria-label', recipe.title);
    for (const [other, node] of heads) node.setAttribute('aria-pressed', String(other === recipe));
    fill(content, h('p.soft', null, recipe.summary), stepList(recipe));
    content.querySelector('.copy .btn')?.classList.add('btn-primary');
    content.scrollTop = 0;
  }
  const list = (label, items) => items.length > 0 && h('div', { role: 'group', 'aria-label': label }, h('span.tiny.quiet', null, label), items.map((recipe) => {
    const node = h('button', { type: 'button', onclick: () => open(recipe) }, recipe.title);
    heads.set(recipe, node);
    return node;
  }));
  const { general, tools } = split(recipes);
  const names = h('div.recipe-names.scroll', null, list(TEXT.ways, general), list(TEXT.tools, tools));
  open(first);
  return h('div.recipe-browser', null, names, menu, content);
}

// Where the work of a connection can be watched.
function placeOf({ type, world_id: world, resident_id: resident }) {
  if (world) return `#/worlds/${world}`;
  if (resident) return `#/residents/${resident}`;
  if (type.startsWith('life')) return '#/overview';
  return type === 'host' ? '#/worlds' : '#/tasks';
}

// Follows the new connection on the page's own refresh loop, until an AI came in or the window is closed.
function liveLine(ctx, { id, scope }) {
  let latest = { last_seen: null, last_client: null };
  async function load() {
    if (latest.last_seen) return latest;
    const { keys } = await ctx.api.get('/keys', { signal: ctx.signal });
    const { last_seen, last_client } = keys.find((key) => key.id === id) ?? latest;
    latest = { last_seen, last_client };
    return latest;
  }
  const line = ctx.live({
    selector: 'div.connect-live', load,
    draw: ({ last_seen: seen, last_client: client }) => (seen
      ? h('div.row', null, mark(CONNECTION_STATE.active), client && h('span.clip.soft', null, client), button(TEXT.go, { small: true, href: placeOf(scope) }))
      : h('div.row', null, mark({ ...CONNECTION_STATE.waiting, label: TEXT.waiting }), h('span.small.soft', null, TEXT.laterOn))),
  });
  line.setAttribute('aria-live', 'polite');
  return line;
}

// After a connection was made, or got a new code: the only time its code is on screen.
export function showWayIn(ctx, { key, recipes }) {
  const foot = h('div.connect-foot');
  const overlay = openOverlay({
    title: TEXT.title(key.label), width: 900, foot,
    body: h('div.connect-plug', null, h('p.soft', null, TEXT.pick), recipeBrowser(recipes, recipes.find(({ surface }) => surface === 'prompt') ?? recipes[0])),
    onClose: () => ctx.refresh(),
  });
  overlay.lock(); // A stray click must not throw the code away.
  fill(foot, liveLine(ctx, key), button(TEXT.done, { onclick: overlay.close }));
  overlay.node.querySelector('.copy .btn')?.focus();
}
