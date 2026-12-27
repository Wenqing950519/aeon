// 實驗室: does the past change what somebody decides, and how far has each world come.
import { miniBars, segmentBar } from '../charts.mjs';
import { button, emptyState, pageFrame, panel, residentColor, tile, tiles } from '../components.mjs';
import { toast } from '../overlay.mjs';
import { outcomeLegend } from '../rounds.mjs';
import { formatNumber, h } from '../ui.mjs';
import { SEVERITY, TASK_STATUS } from '../words.mjs';
import { compareButton, comparisonsPanel, startCompare } from './overview-compare.mjs';
import { createIslandsMonitor } from './overview-islands.mjs';
import { worldRow } from './overview-worlds.mjs';
import { lessonParts } from './resident-lessons.mjs';

const TEXT = {
  title: '實驗室',
  what: '看過去的經驗會不會改變決定：把同一位居民分成幾份，放進一樣的情況，比較他們怎麼做。實驗用的都是副本，本人不受影響。',
  openWorld: '開一個世界',
  tiles: {
    residents: '居民', finished: '各自完成的任務', most: (count) => `完成最多的 ${count} 位`, times: ' 件',
    worlds: '世界', running: '個進行中', ongoing: '進行', ended: '結束', stopped: '停住',
    tasks: '任務', toDo: '件還沒做完', open: '等待',
    lessons: '心得', toReview: '條待審',
    alerts: '警示', unhandled: '則待處理',
  },
  worlds: '世界進度', noWorlds: '還沒有世界。開一個，看居民一起做決定。',
  seeAll: (count) => `看全部 ${count} 個`,
};
const SHOWN = 8;

async function load(ctx, monitor) {
  const [overview, lab] = await Promise.all([ctx.readOverview(), ctx.api.get('/lab')]);
  monitor.update({ paused: overview.aeon.paused, tasks: lab.counts.tasks, recent: lab.recent });
  return { overview, lab };
}

function residentTile({ overview: { counts }, lab: { residents } }) {
  const items = residents.map(({ name, color, tasks_done: value }) => ({ label: name, color: residentColor(color), value }));
  return tile({
    label: TEXT.tiles.residents, about: 'resident', value: counts.residents, unit: '位', href: '#/residents', span: 1.1,
    note: residents.length < counts.residents ? TEXT.tiles.most(residents.length) : TEXT.tiles.finished,
    chart: miniBars(items, { label: TEXT.tiles.finished, unit: TEXT.tiles.times }),
  });
}

function shareTile({ parts, ...options }) {
  return tile({ ...options, chart: segmentBar(parts, { label: options.label }) });
}

function valueTiles(data) {
  const { overview: { counts }, lab: { counts: all } } = data;
  const words = TEXT.tiles;
  return tiles(
    residentTile(data),
    shareTile({
      label: words.worlds, about: 'world', value: counts.running_worlds, unit: words.running, href: '#/worlds',
      parts: [
        { label: words.ongoing, value: all.worlds.running, color: 'var(--world)' },
        { label: words.stopped, value: all.worlds.paused + all.worlds.limit_reached + all.worlds.draft, color: 'var(--waiting)' },
        { label: words.ended, value: all.worlds.finished, color: 'var(--done)' },
      ],
    }),
    shareTile({
      label: words.tasks, about: 'task', value: counts.open_tasks + counts.claimed_tasks, unit: words.toDo, href: '#/tasks',
      parts: [
        { label: words.open, value: counts.open_tasks, color: 'var(--waiting)' },
        { label: TASK_STATUS.claimed.label, value: counts.claimed_tasks, color: 'var(--running)' },
        { label: TASK_STATUS.done.label, value: all.tasks.done, color: 'var(--done)' },
      ],
    }),
    shareTile({
      label: words.lessons, about: 'lesson', value: counts.pending_lessons, unit: words.toReview, href: '#/lessons',
      parts: lessonParts(all.lessons),
    }),
    shareTile({
      label: words.alerts, about: 'alert', value: counts.open_alerts, unit: words.unhandled, href: '#/alerts',
      parts: [
        { label: SEVERITY.critical.label, value: all.alerts.critical, color: 'var(--red)' },
        { label: SEVERITY.warn.label, value: all.alerts.warn, color: 'var(--amber-mark)' },
        { label: SEVERITY.info.label, value: all.alerts.info, color: 'var(--waiting)' },
      ],
    }),
  );
}

// Only whole rows, and the way to all of them.
function worldsPanel({ worlds }, total) {
  const shown = worlds.slice(0, SHOWN);
  return panel({
    title: TEXT.worlds, tools: shown.length ? [outcomeLegend(), h('a.link.small', { href: '#/worlds' }, TEXT.seeAll(formatNumber(total)))] : [],
    body: shown.length ? h('div.overview-rows', null, shown.map(worldRow)) : emptyState({ text: TEXT.noWorlds, action: button(TEXT.openWorld, { icon: 'add', href: '#/worlds?new=1' }) }),
  });
}

function draw(ctx, data) {
  const { overview: { counts }, lab } = data;
  return pageFrame({
    title: TEXT.title,
    actions: [button(TEXT.openWorld, { icon: 'add', href: '#/worlds?new=1' }), button('分組實驗', { icon: 'chart', href: '#/experiments' }), compareButton(ctx)],
    body: h('div.overview', null,
      h('p.overview-what.soft', null, TEXT.what),
      comparisonsPanel(lab, { hasResidents: counts.residents > 0 }),
      (counts.residents > 0 || counts.worlds > 0) && valueTiles(data),
      worldsPanel(lab, counts.worlds)),
  });
}

export default {
  id: 'lab',
  route: '/lab',
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'chart' },
  styles: 'overview',
  render(ctx) {
    const monitor = createIslandsMonitor(ctx.signal);
    const page = ctx.live({ selector: 'div.whole', load: () => load(ctx, monitor), draw: (data) => draw(ctx, data) });
    if (ctx.query.compare) {
      ctx.setQuery({ compare: null });
      startCompare(ctx).catch(({ message }) => toast(message, { tone: 'red' }));
    }
    return h('div.overview-layout', null, page, monitor.node);
  },
};
