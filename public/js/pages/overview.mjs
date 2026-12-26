// 總覽: what is going on, what needs the admin, and how far each world has come.
import { describeActivity } from '../activity.mjs';
import { miniBars, segmentBar } from '../charts.mjs';
import { avatar, button, emptyState, entity, markOnly, pageFrame, panel, residentColor, rows, tile, tiles } from '../components.mjs';
import { worldLog } from '../feeds.mjs';
import { outcomeLegend, readProgress } from '../rounds.mjs';
import { formatMoment, h } from '../ui.mjs';
import { SEVERITY, TASK_STATUS } from '../words.mjs';
import { firstRun, needsFirstRun } from './overview-start.mjs';
import { worldRow } from './overview-worlds.mjs';
import { lessonParts } from './resident-lessons.mjs';

const TEXT = {
  title: '總覽',
  paused: '紀元暫停中，所有 AI 都停下來了',
  waiting: (count) => `有 ${count} 件事等你處理`,
  running: (count) => `${count} 個世界進行中，沒有事等你處理`,
  quiet: '現在沒有世界在進行',
  addResident: '加一位居民',
  openWorld: '開一個世界',
  newKey: '發一把鑰匙',
  tiles: {
    residents: '居民', finished: '各自完成的任務', times: ' 件',
    worlds: '世界', running: '個進行中', ongoing: '進行', ended: '結束', stopped: '停住',
    tasks: '任務', toDo: '件還沒做完', open: '等待',
    lessons: '心得', toReview: '條待審',
    alerts: '警示', unhandled: '則待處理',
  },
  worlds: '世界進度',
  attention: '等你處理',
  allClear: '目前沒有需要你處理的事。',
  recent: '最近發生的事',
  nothingYet: '還沒有任何動作。',
  seeAll: '看全部',
};

// What the admin can do about each kind of notice: a link, or a command that finishes the job right here.
const FIXES = {
  alert: { label: '看警示', path: () => '#/alerts' },
  pending_lesson: { label: '審核心得', path: () => '#/lessons' },
  memory_full: { label: '交辦整理', path: (id) => `#/tasks?new=tidy&resident=${id}` },
  memory_tidy: { label: '看整理結果', path: (id, { task_id: task }) => `#/tasks/${task}` },
  world_draft: { label: '開始', command: 'start', done: '世界開始了。' },
  world_paused: { label: '恢復', command: 'resume', done: '世界恢復進行了。' },
  world_limit: { label: '看世界', path: (id) => `#/worlds/${id}` },
  world_ready: { label: '結算這一回合', command: 'settle', done: '這一回合結算好了。' },
  world_host: { label: '決定結果', path: (id) => `#/worlds/${id}` },
  world_idle: { label: '開始下一回合', command: 'open-round', done: '下一回合開始了。' },
};

const WORLD_ORDER = ['running', 'paused', 'limit_reached', 'draft', 'finished'];

async function load(ctx) {
  const overview = await ctx.readOverview();
  if (needsFirstRun(overview)) return { overview };
  const worlds = overview.worlds.toSorted((left, right) => WORLD_ORDER.indexOf(left.status) - WORLD_ORDER.indexOf(right.status));
  const [{ residents }, { alerts }, feeds] = await Promise.all([ctx.api.get('/residents'), ctx.api.get('/alerts', { query: { status: 'open' } }), Promise.all(worlds.map(worldLog))]);
  return { overview, residents, alerts, worlds: worlds.map((world, index) => ({ world, progress: readProgress(world, feeds[index]) })) };
}

const countOf = (items, test) => items.filter(test).length;

function residentTile({ residents, overview }) {
  const items = residents.filter(({ status }) => status === 'active').map(({ name, color, tasks_done: value }) => ({ label: name, color: residentColor(color), value }));
  return tile({
    label: TEXT.tiles.residents, about: 'resident', value: overview.counts.residents, unit: '位', note: TEXT.tiles.finished, href: '#/residents', span: 1.1,
    chart: miniBars(items, { label: TEXT.tiles.finished, unit: TEXT.tiles.times }),
  });
}

function shareTile({ parts, ...options }) {
  return tile({ ...options, chart: segmentBar(parts, { label: options.label }) });
}

function valueTiles(data) {
  const { overview: { counts, worlds }, alerts: open } = data;
  const words = TEXT.tiles;
  const status = (...names) => countOf(worlds, (world) => names.includes(world.status));
  const alerts = (severity) => countOf(open, (alert) => alert.severity === severity);
  return tiles(
    residentTile(data),
    shareTile({
      label: words.worlds, about: 'world', value: counts.running_worlds, unit: words.running, href: '#/worlds',
      parts: [
        { label: words.ongoing, value: status('running'), color: 'var(--world)' },
        { label: words.stopped, value: status('paused', 'limit_reached', 'draft'), color: 'var(--waiting)' },
        { label: words.ended, value: status('finished'), color: 'var(--done)' },
      ],
    }),
    shareTile({
      label: words.tasks, about: 'task', value: counts.open_tasks + counts.claimed_tasks, unit: words.toDo, href: '#/tasks',
      parts: [
        { label: words.open, value: counts.open_tasks, color: 'var(--waiting)' },
        { label: TASK_STATUS.claimed.label, value: counts.claimed_tasks, color: 'var(--running)' },
        { label: TASK_STATUS.done.label, value: counts.tasks.done, color: 'var(--done)' },
      ],
    }),
    shareTile({
      label: words.lessons, about: 'lesson', value: counts.pending_lessons, unit: words.toReview, href: '#/lessons',
      parts: lessonParts(counts.lessons),
    }),
    shareTile({
      label: words.alerts, about: 'alert', value: counts.open_alerts, unit: words.unhandled, href: '#/alerts',
      parts: [
        { label: SEVERITY.critical.label, value: alerts('critical'), color: 'var(--red)' },
        { label: SEVERITY.warn.label, value: alerts('warn'), color: 'var(--amber-mark)' },
        { label: SEVERITY.info.label, value: alerts('info'), color: 'var(--waiting)' },
      ],
    }),
  );
}

function attentionRow(ctx, item) {
  const { kind, severity, target_id: id, text } = item;
  const { label, path, command, done } = FIXES[kind];
  const act = (node) => ctx.act(node, () => ctx.api.post(`/worlds/${id}/${command}`), { done });
  const fix = path ? button(label, { small: true, href: path(id, item) }) : button(label, { small: true, onclick: act, disabled: ctx.overview?.aeon.paused });
  return h('li', null, markOnly(SEVERITY[severity]), h('span.grow.clip-2', { title: text }, text), fix);
}

function attentionPanel(ctx, { attention: items }) {
  return panel({ title: TEXT.attention, scroll: true, body: items.length ? rows(items.map((item) => attentionRow(ctx, item))) : emptyState({ text: TEXT.allClear }) });
}

function activityRow(event, colors, people) {
  const { about, text } = describeActivity(event, people);
  const resident = event.resident_name && about === 'resident';
  return h('li', null,
    h('span.num.tiny.quiet', null, formatMoment(event.at)),
    resident ? avatar({ name: event.resident_name, color: colors.get(event.data.resident_id) }) : entity(about),
    h('span.grow.clip', { title: text }, text),
    event.world_name && h('span.tiny.quiet.clip', null, event.world_name));
}

function activityPanel({ overview, residents }) {
  const people = new Map(overview.worlds.map((world) => [world.id, world.people]));
  const colors = new Map(residents.map(({ id, color }) => [id, color]));
  const items = overview.recent_events.map((event) => activityRow(event, colors, people.get(event.world_id)));
  return panel({
    title: TEXT.recent, scroll: true, tools: [h('a.link.small', { href: '#/activity' }, TEXT.seeAll)],
    body: items.length ? rows(items, { tight: true }) : emptyState({ text: TEXT.nothingYet }),
  });
}

function headline({ aeon, counts, attention }) {
  if (aeon.paused) return TEXT.paused;
  if (attention.length) return TEXT.waiting(attention.length);
  return counts.running_worlds ? TEXT.running(counts.running_worlds) : TEXT.quiet;
}

function draw(ctx, data) {
  const { overview } = data;
  if (!data.worlds) return firstRun(ctx, overview);
  return pageFrame({
    title: headline(overview),
    actions: [button(TEXT.addResident, { icon: 'add', href: '#/residents?new=1' }), button(TEXT.openWorld, { icon: 'add', href: '#/worlds?new=1' }), button(TEXT.newKey, { icon: 'key', href: '#/connect?new=1', variant: overview.counts.active_keys || overview.aeon.paused ? null : 'primary' })],
    body: h('div.overview', null,
      valueTiles(data),
      h('div.overview-main', null,
        panel({ title: TEXT.worlds, scroll: true, tools: [outcomeLegend()], body: h('div.overview-rows', null, data.worlds.map(worldRow)) }),
        activityPanel(data)),
      attentionPanel(ctx, overview)),
  });
}

export default {
  id: 'overview',
  route: '/overview',
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'overview' },
  styles: 'overview',
  render: (ctx) => ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) }),
};
