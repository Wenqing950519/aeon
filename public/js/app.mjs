// Starts the interface: routes, the refresh loop, and what each page receives as ctx. See public/README.md.
import './secure.mjs';
import { api, isAbort, onWholePageRefusal } from './api.mjs';
import { nameOf } from './brand.mjs';
import { emptyState, errorState } from './components.mjs';
import { createRegion } from './live.mjs';
import { runAction } from './overlay.mjs';
import { pages } from './pages/index.mjs';
import { readSession } from './session.mjs';
import { createShell } from './shell.mjs';
import { signInScreen } from './sign-in.mjs';
import { loadStyles } from './styles.mjs';
import { applyTheme } from './theme.mjs';
import { fill, h, refreshTimes } from './ui.mjs';

const REFRESH_EVERY = 4000;
const HOME = '/overview';
const TEXT = { missing: '找不到這一頁。', home: '回到總覽', unsafe: '這個網址沒有加密，請改用 https 開頭的網址打開。', safe: '打開 https 網址' };

let overview = null;
let current = null;
let timer = null;
let pageTitle = '';
let isOpen = false; // False while the sign-in screen stands in front: then nothing asks for data.

const badges = {
  residents: ({ pending_lessons: value }) => value > 0 && { value, title: `${value} 條心得等你審核`, urgent: true },
  tasks: ({ open_tasks: open, claimed_tasks: claimed }) => open + claimed > 0 && { value: open + claimed, title: `${open + claimed} 件還沒做完` },
  alerts: ({ open_alerts: value }) => value > 0 && { value, title: `${value} 則警示還沒處理`, urgent: true },
};

applyTheme();
const root = document.querySelector('#app');
const shell = createShell({
  links: pages.filter(({ nav }) => nav).map(({ id, route, nav }) => ({ id, href: `#${route}`, ...nav, badge: badges[id] })),
  refresh: refreshAll,
});

function match(route, path) {
  const wanted = route.split('/');
  const given = path.split('/');
  if (wanted.length !== given.length) return null;
  const params = {};
  for (const [index, part] of wanted.entries()) {
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(given[index]);
    else if (part !== given[index]) return null;
  }
  return params;
}

function readAddress() {
  const [path, search] = (location.hash.slice(1).replace(/^\/$/, '') || HOME).split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(search)) };
}

const address = (path, query = {}) => {
  const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value != null && value !== ''));
  return `#${path}${search.size ? `?${search}` : ''}`;
};

function createContext(page, params, query) {
  const leave = new AbortController();
  const regions = new Set();
  return {
    params,
    query,
    regions,
    leave,
    signal: leave.signal,
    api,
    get overview() { return overview; },
    readOverview: async () => overview ?? api.get('/overview'),
    refresh: refreshAll,
    go: (path, next) => { location.hash = address(path, next); },
    setQuery(changes) {
      Object.assign(query, changes);
      history.replaceState(null, '', address(readAddress().path, query));
    },
    setTitle(title) { pageTitle = title; showTitle(); },
    live(options) {
      const region = createRegion(options);
      regions.add(region);
      region.refresh();
      return region.node;
    },
    async act(node, work, options) {
      const result = await runAction(node, work, options);
      if (result) await refreshAll();
      return result;
    },
  };
}

function showTitle() {
  document.title = [pageTitle, nameOf(overview?.aeon)].filter(Boolean).join(' - ');
}

async function refreshAll() {
  clearTimeout(timer);
  if (!isOpen) return;
  try {
    overview = await api.get('/overview');
    shell.update(overview);
    showTitle();
    refreshTimes();
    if (current) {
      const { page, ctx } = current;
      await Promise.all([...ctx.regions].map((region) => region.refresh()));
      if (!ctx.signal.aborted) await page.refresh?.(ctx);
    }
  } catch (error) {
    if (!error.code) throw error;
    shell.unreachable();
  } finally {
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(refreshAll, REFRESH_EVERY);
  }
}

// `also` lists further addresses of the same page, such as a detail opened over its list.
function findPage(path) {
  for (const page of pages) {
    for (const route of [page.route, ...(page.also ?? [])]) {
      const params = match(route, path);
      if (params) return { page, params };
    }
  }
  return null;
}

async function showPage() {
  if (!isOpen) return;
  current?.ctx.leave.abort();
  const { path, query } = readAddress();
  const found = findPage(path);
  if (!found) {
    current = null;
    shell.select(null);
    fill(shell.sheet, emptyState({ page: true, title: TEXT.missing, action: h('a.btn', { href: `#${HOME}` }, TEXT.home) }));
    return;
  }
  const { page, params } = found;
  const ctx = createContext(page, params, query);
  current = { page, ctx };
  shell.select(page.nav ? page.id : page.parent);
  ctx.setTitle(page.title);
  try {
    await loadStyles(page.styles);
    const content = await page.render(ctx);
    if (ctx.signal.aborted) return;
    fill(shell.sheet, content);
    shell.sheet.scrollTop = 0;
  } catch (error) {
    if (isAbort(error) || ctx.signal.aborted) return;
    fill(shell.sheet, errorState(error, showPage));
    if (!error.code) throw error;
  }
}

// Signing in starts the page afresh, so nothing read earlier stays behind. The address, and with it the page, stays the same.
function showSignIn(session) {
  const screen = signInScreen(session, () => location.reload());
  fill(root, screen.node);
  pageTitle = screen.title;
  showTitle();
  screen.focus();
}

function closeDashboard() {
  isOpen = false;
  clearTimeout(timer);
  current?.ctx.leave.abort();
  for (const dialog of document.querySelectorAll('dialog')) dialog.close();
}

// The session ended while the dashboard was open.
async function askToSignIn() {
  if (!isOpen) return;
  closeDashboard();
  showSignIn(await readSession());
}

function askForHttps() {
  closeDashboard();
  const address = location.href.replace(/^http:/, 'https:');
  fill(root, emptyState({ page: true, title: TEXT.unsafe, action: h('a.btn', { href: address }, TEXT.safe) }));
}

async function openDashboard() {
  isOpen = true;
  fill(root, shell.node);
  shell.start();
  await refreshAll();
  await showPage();
}

onWholePageRefusal({ sign_in_needed: askToSignIn, https_needed: askForHttps });
const session = await readSession();
if (session.signed_in) await openDashboard();
else showSignIn(session);
addEventListener('hashchange', showPage);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAll(); });
