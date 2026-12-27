import { button } from '../components.mjs';
import { openOverlay } from '../overlay.mjs';
import { fill, formatMoment, formatNumber, h } from '../ui.mjs';
import { islandSnapshot, newestIslandCue } from './overview-islands-data.mjs';
import { canReachIslands, watchIslandStage } from './overview-islands-stage.mjs';

const TITLE = '紀元群島';
const SNAPSHOT_TIMEOUT = 12_000;
const COUNTS = [
  ['open', '等待', 'waiting'],
  ['claimed', '已領取', 'running'],
  ['done', '已完成', 'done'],
];
const SITES = ['市集', '觀測站', '通訊站'];

function summary(limit) {
  const values = new Map(COUNTS.map(([key]) => [key, h('dd.num', null, formatNumber(null))]));
  const counts = h('dl.overview-islands-counts', null, COUNTS.map(([key, label, tone]) =>
    h(`div.t-${tone}`, null, h('dt', null, label), values.get(key))));
  const list = h('ul.overview-islands-events');
  const empty = h('p.overview-islands-empty.quiet.small');
  const node = h('div.overview-islands-summary', null, counts,
    h('section.overview-islands-recent', { 'aria-label': '最近的任務活動' },
      h('h3.tiny.quiet', null, '最近的任務活動'), list, empty));
  let listed = null;

  return { node, update(snapshot) {
    for (const [key, value] of values) {
      const next = formatNumber(snapshot?.counts[key]);
      if (value.textContent !== next) value.textContent = next;
    }
    const events = snapshot?.events.slice(0, limit) ?? [];
    const emptyText = snapshot ? '還沒有任務活動。' : '尚未讀到任務活動。';
    if (empty.textContent !== emptyText) empty.textContent = emptyText;
    const print = JSON.stringify(events);
    if (print === listed) return;
    listed = print;
    empty.hidden = events.length > 0;
    fill(list, events.map(eventRow));
  } };
}

const eventRow = ({ at, label, tone, text, world }) => h('li', null,
  h('time.num.quiet.tiny', { datetime: at }, formatMoment(at)),
  h(`span.overview-islands-event-status.t-${tone}.tiny`, null, label),
  h('span.overview-islands-event-text.small', { title: text }, text),
  world && h('span.overview-islands-event-world.quiet.tiny', { title: world }, world));

function scene() {
  const surface = h('div.overview-islands-surface', { 'aria-hidden': 'true' },
    h('div.overview-islands-land', null, SITES.map(() => h('span'))));
  const picture = h('figure.overview-islands-figure', { 'aria-label': '群島活動示意' }, surface,
    h('figcaption.overview-islands-sites.tiny', null, SITES.map((site) => h('span', null, site))));
  return { surface, picture };
}

function freshness(known, lastUpdate, disconnected) {
  if (disconnected || Date.now() - lastUpdate >= SNAPSHOT_TIMEOUT) return known ? '顯示上次更新' : '暫時連不上紀元';
  if (!known) return '正在讀取';
  return known.paused ? '紀元暫停中' : '即時更新';
}

export function createIslandsMonitor(signal) {
  const { surface, picture } = scene();
  const slot = h('div.overview-islands-slot', null, picture);
  const compact = summary(1);
  const status = h('span.overview-islands-fresh.tiny', { role: 'status' });
  const expand = button('展開', { small: true, onclick: open });
  expand.setAttribute('aria-haspopup', 'dialog');
  const node = h('section.overview-islands', { 'aria-label': TITLE },
    h('header.overview-islands-head', null, h('h2', null, TITLE), status, expand),
    h('div.overview-islands-content', null, slot, compact.node));
  const updateStage = watchIslandStage(surface, signal);
  let snapshot = null;
  let lastUpdate = Date.now();
  let disconnected = !canReachIslands();
  let staleTimer = null;
  let cue = null;
  let overlay = null;
  let detail = null;

  function sync() {
    const next = freshness(snapshot, lastUpdate, disconnected);
    const current = next === '即時更新';
    for (const label of detail ? [status, detail.status] : [status]) {
      if (label.textContent !== next) label.textContent = next;
      label.classList.toggle('is-current', current);
    }
    updateStage(current, cue);
  }

  function open() {
    if (overlay) return;
    detail = { ...summary(5), status: h('span.overview-islands-fresh.tiny', { role: 'status' }) };
    detail.update(snapshot);
    const note = h('div.row-wide.tiny.quiet', null, h('span', null, '任務活動示意'), detail.status);
    overlay = openOverlay({ title: TITLE, width: 940,
      body: h('div.overview-islands-expanded', null, note, picture, detail.node),
      onClose() {
        if (!signal.aborted) slot.append(picture);
        overlay = null;
        detail = null;
      },
    });
    sync();
  }

  addEventListener('online', sync, { signal });
  addEventListener('offline', () => {
    disconnected = !canReachIslands();
    sync();
  }, { signal });
  document.addEventListener('visibilitychange', sync, { signal });
  signal.addEventListener('abort', () => {
    clearTimeout(staleTimer);
    overlay?.close();
  }, { once: true });
  compact.update(null);
  staleTimer = setTimeout(sync, SNAPSHOT_TIMEOUT);
  sync();

  return { node, update(latest) {
    if (signal.aborted) return;
    const next = islandSnapshot(latest);
    lastUpdate = Date.now();
    disconnected = false;
    cue = newestIslandCue(snapshot, next, lastUpdate) ?? cue;
    snapshot = next;
    compact.update(snapshot);
    detail?.update(snapshot);
    clearTimeout(staleTimer);
    staleTimer = setTimeout(sync, SNAPSHOT_TIMEOUT);
    sync();
  } };
}
