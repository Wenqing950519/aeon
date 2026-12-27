// Starts the interface: routes, the refresh loop, and what each page receives as ctx. See public/README.md.
import './secure.mjs';
import { api, isAbort, onWholePageRefusal, shared } from './api.mjs';
import { tabTitle } from './brand.mjs';
import { emptyState, errorState } from './components.mjs';
import { letGo } from './focus.mjs';
import { noteVisit } from './last-visit.mjs';
import { createRegion, createRegions, inOrder } from './live.mjs';
import { coverPage, hidePage, runAction, tellWhatWaits } from './overlay.mjs';
import { createPace } from './pace.mjs';
import { pages } from './pages/index.mjs';
import { matchRoute, readAddress, writeAddress } from './route.mjs';
import { openEntry, rememberPlace, returnToPlace, scrollWithKeysAndWheel } from './scrolling.mjs';
import { isSignedIn, leaveWithOtherTabs, readSession, usesSignIn } from './session.mjs';
import { createShell } from './shell.mjs';
import { signInScreen } from './sign-in.mjs';
import { isResearch } from './space.mjs';
import { followStops } from './stops.mjs';
import { loadStyles } from './styles.mjs';
import { applyTheme } from './theme.mjs';
import { fill, h, refreshTimes } from './ui.mjs';

const HOME = '/overview';
const FIRST_OF_GROUP = ['alerts', 'connect'];
const TEXT = { missing: '找不到這一頁。', home: '回到首頁', back: (name) => `回到${name}`, unsafe: '這個網址沒有加密，請改用 https 開頭的網址打開。', safe: '打開 https 網址' };

let overview = null;
let current = null;
let pageTitle = '';
let hasShown = false;
let isOpen = false; // False while the sign-in screen stands in front: then nothing asks for data.

const badges = {
  residents: ({ pending_lessons: value }) => value > 0 && { value, title: `${value} 條心得等你審核`, urgent: true },
  tasks: ({ open_tasks: open, claimed_tasks: claimed }) => open + claimed > 0 && { value: open + claimed, title: `${open + claimed} 件還沒做完` },
  alerts: ({ open_alerts: value }) => value > 0 && { value, title: `${value} 則警示還沒處理`, urgent: true },
};

applyTheme();
const root = document.querySelector('#app');
const pace = createPace({ everything: refreshPage, numbers: readNumbers });
const refreshAll = pace.now;
const shell = createShell({
  links: pages.filter(({ nav }) => nav).map(({ id, route, nav }) => ({ id, href: `#${route}`, ...nav, badge: badges[id], startsGroup: FIRST_OF_GROUP.includes(id) })),
  refresh: refreshAll,
  onName: showTitle,
});

const emptyPage = (title, { href, label }) => emptyState({ isAlone: true, title, action: h('a.btn', { href }, label) });
const wayHome = { href: `#${HOME}`, label: TEXT.home };

// From one thing back to the list it is in, which can be the same page.
function wayBack(page, params) {
  const list = Object.keys(params).length > 0 && (pages.find(({ id }) => id === page.parent) ?? page);
  return list ? { href: `#${list.route}`, label: TEXT.back(list.title) } : wayHome;
}

function createContext(page, params, query) {
  const leave = new AbortController();
  const regions = createRegions();
  return {
    params,
    query,
    regions,
    leave,
    signal: leave.signal,
    api,
    get overview() { return overview; },
    get spaceName() { return shell.spaces.name; },
    readOverview: async () => overview ?? api.get('/overview'),
    refresh: refreshAll,
    go: (path, next) => { location.hash = writeAddress(path, next); },
    setQuery(changes) {
      Object.assign(query, changes);
      history.replaceState(history.state, '', writeAddress(readAddress(location.hash).path, query));
    },
    setTitle(title) { pageTitle = title; showTitle(); },
    live(options) {
      const region = createRegion({ gone: (error) => emptyPage(error.message, wayBack(page, params)), ...options });
      regions.add(region, region.refresh());
      return region.node;
    },
    // The page shows the new state before the message says so: 「恢復了」 never stands beside 「暫停中」.
    act: (node, work, options) => runAction(node, async () => {
      const result = await work();
      await refreshAll();
      return result;
    }, options),
  };
}

function showTitle() {
  const title = isResearch && overview ? `${shell.spaces.name} · ${pageTitle}` : pageTitle;
  document.title = tabTitle(title, overview);
}

// An answer from before a command must not undo what the page has shown since. Resolves to false when a later one counts.
const takeTurn = inOrder();
async function readOverview() {
  const isLate = takeTurn();
  try {
    const answer = await api.get('/overview');
    if (isLate()) return false;
    overview = answer;
  } catch (error) {
    if (isLate()) return false;
    throw error;
  }
  showTitle();
  return true;
}

// Nobody sees the page. Its title still says from afar whether something waits.
async function readNumbers() {
  try {
    await readOverview();
  } catch (error) {
    if (!error.code) throw error;
  }
}

let newest; // the refresh that was asked for last
function refreshPage() {
  newest = readEverything();
  return newest;
}

async function readEverything() {
  try {
    if (!await readOverview()) return await newest;
    noteVisit();
    refreshTimes();
    if (current) {
      const { page, ctx } = current;
      const isInTouch = await ctx.regions.refresh();
      if (!isInTouch && !ctx.signal.aborted) return shell.unreachable();
      if (!ctx.signal.aborted) await page.refresh?.(ctx);
    }
    shell.update(overview);
  } catch (error) {
    if (!error.code) throw error;
    shell.unreachable();
  }
}

// `also` lists further addresses of the same page, such as a detail opened over its list.
function findPage(path) {
  for (const page of pages) {
    for (const route of [page.route, ...(page.also ?? [])]) {
      const params = matchRoute(route, path);
      if (params) return { page, params };
    }
  }
  return null;
}

// An address that leads to no page.
const nowhere = { params: {}, page: { title: '', render: () => emptyPage(TEXT.missing, wayHome) } };

// Whoever pressed a link that is no longer there goes on from the top of the new page. A page that has just been opened
// is walked through from the very beginning.
async function settle(ctx, { entry, wasOpen, isFirst }) {
  shell.sheet.scrollTop = 0;
  if (!isFirst && document.activeElement === document.body) shell.sheet.focus({ preventScroll: true });
  if (!wasOpen) return;
  await ctx.regions.firstAnswers();
  if (!ctx.signal.aborted && shell.sheet.scrollTop === 0) returnToPlace(entry, shell.sheet);
}

async function showPage() {
  if (!isOpen) return;
  if (current) rememberPlace(current.place.entry, shell.sheet);
  const place = { ...openEntry(), isFirst: !hasShown };
  hasShown = true;
  current?.ctx.leave.abort();
  const { path, query } = readAddress(location.hash);
  const { page, params } = findPage(path) ?? nowhere;
  const ctx = createContext(page, params, query);
  current = { page, ctx, place };
  shell.select(page.nav ? page.id : page.parent);
  ctx.setTitle(page.title);
  try {
    await loadStyles(page.styles);
    const content = await page.render(ctx);
    if (ctx.signal.aborted) return;
    shell.sheet.replaceChildren(content);
    letGo();
    await settle(ctx, place);
  } catch (error) {
    if (isAbort(error) || ctx.signal.aborted) return;
    fill(shell.sheet, error.code === 'not_found' ? emptyPage(error.message, wayBack(page, params)) : errorState(error, showPage));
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

// The session ran out while somebody was at work. The page is covered as it is, so that the same admin signs in, here or
// in another tab, and goes on with what was half written. When nobody comes back for a while, nothing of it stays.
// Until then it is out of sight, but whoever opens the browser's tools for developers can read it. Ten minutes of that are
// the price for not losing the work of somebody who was writing.
const COVERED_FOR = 10 * 60_000;
async function coverUntilSignedIn() {
  const session = await readSession();
  if (session.signed_in) return;
  const late = setTimeout(() => location.reload(), COVERED_FOR);
  const back = new AbortController();
  const title = pageTitle;
  const address = location.hash;
  overview = null;
  isOpen = false;
  await new Promise((resolve) => {
    const screen = signInScreen(session, resolve, { isBack: true });
    back.signal.addEventListener('abort', coverPage(screen.title, screen.node));
    document.addEventListener('visibilitychange', async () => { if (!document.hidden && await isSignedIn()) resolve(); }, { signal: back.signal });
    pageTitle = screen.title;
    showTitle();
    screen.focus();
  });
  clearTimeout(late);
  back.abort();
  isOpen = true;
  pageTitle = title;
  showTitle();
  if (location.hash !== address) showPage();
}

// Somebody signed out or changed the password, perhaps because this computer is no longer in their hands.
async function startAfresh() {
  if (await isSignedIn()) return; // The new password was set in this browser, a moment ago.
  location.reload();
  await new Promise(() => {});
}

// Every request that was refused waits for the same person.
const askToSignIn = shared(coverUntilSignedIn);

function askForHttps() {
  isOpen = false;
  pace.stop();
  current?.ctx.leave.abort();
  for (const dialog of document.querySelectorAll('dialog')) dialog.close();
  const address = location.href.replace(/^http:/, 'https:');
  fill(root, emptyState({ isAlone: true, title: TEXT.unsafe, action: h('a.btn', { href: address }, TEXT.safe) }));
  return new Promise(() => {});
}

async function openDashboard() {
  const blocked = await shell.spaces.start();
  if (blocked) return fill(root, blocked);
  isOpen = true;
  fill(root, shell.node);
  shell.start();
  followStops();
  await pace.start();
  await showPage();
  tellWhatWaits();
}

// Another tab may have archived this space. Recheck the same address, never replay in another space.
function checkSpace() {
  pace.stop();
  isOpen = false;
  location.reload();
  return new Promise(() => {});
}

onWholePageRefusal({ sign_in_needed: askToSignIn, signed_out: shared(startAfresh), https_needed: askForHttps, space_unavailable: shared(checkSpace) });
leaveWithOtherTabs();
const session = await readSession();
if (session.signed_in) await openDashboard();
else showSignIn(session);
addEventListener('hashchange', showPage);
// The browser may keep this page while another one is open in its tab, and bring it back as it was, perhaps long after
// somebody signed out. It is kept hidden, and shown again once AEON says that the session still holds.
addEventListener('pagehide', () => hidePage(true));
addEventListener('pageshow', async ({ persisted }) => {
  if (!persisted) return;
  if (isResearch || (usesSignIn() && !await isSignedIn())) location.reload();
  else hidePage(false);
});
scrollWithKeysAndWheel();
