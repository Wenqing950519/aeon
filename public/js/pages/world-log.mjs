// The activity of one world, newest first, one round at a time if wanted; and its open tasks.
import { describeActivity, describeActor } from '../activity.mjs';
import { button, emptyState, entity, filterSelect, mark, rows, tabs } from '../components.mjs';
import { isEpisode } from '../rounds.mjs';
import { fill, formatMoment, h, timeAgo } from '../ui.mjs';
import { TASK_KIND, TASK_STATUS, connectionName } from '../words.mjs';

const TEXT = {
  label: '活動與任務', log: '活動紀錄', tasks: '任務',
  filter: '看哪一回合', all: '全部回合', round: (number) => `第 ${number} 回合`, before: '開始之前',
  nothing: '這一回合沒有紀錄。', noTasks: '目前沒有等著做的任務。', openTasks: '到任務頁處理',
  until: '保留時間', cut: (count) => `只列出最新 ${count} 筆。選一個回合可以看更早的。`,
};
const LONGEST = 200;

const roundName = (number) => (number ? TEXT.round(number) : TEXT.before);

function logLine(event, people) {
  const { about, text, tone } = describeActivity(event, people);
  const byAdmin = event.who === 'admin';
  return h(`li.log-line.t-${tone}${byAdmin ? '.is-admin' : ''}`, null, entity(about),
    h('span.small.grow', null, text),
    h('span.log-side', null, event.actor.kind !== 'system' && h('span', null, describeActor(event)), h('time.num', { datetime: event.at }, formatMoment(event.at))));
}

function logLines(events, people, round) {
  const picked = events.filter((event) => round == null || event.round === round).toReversed();
  const lines = [];
  let last = null;
  for (const event of picked.slice(0, LONGEST)) {
    if (event.round !== last) lines.push(h('li.log-round', null, roundName(event.round)));
    last = event.round;
    lines.push(logLine(event, people));
  }
  if (!lines.length) return emptyState({ text: TEXT.nothing });
  return [h('ul.log', null, lines), picked.length > LONGEST && h('p.tiny.quiet', null, TEXT.cut(LONGEST))];
}

const readRound = ({ query: { round } }) => (round == null || round === '' ? null : Number(round));

const drawLog = (ctx, { world, events }) => h('div.scroll', { 'data-scroll': TEXT.log }, logLines(events, world.people, readRound(ctx)));

// The address remembers the round, so a refresh of the page keeps it.
function roundFilter(ctx, { world }, redraw) {
  const numbers = Array.from({ length: world.round + 1 }, (unused, index) => world.round - index);
  return filterSelect({
    label: TEXT.filter, value: readRound(ctx),
    options: [{ value: '', label: TEXT.all }, ...numbers.map((number) => ({ value: number, label: roundName(number) }))],
    onChange: (round) => { ctx.setQuery({ round }); redraw(); },
  });
}

function taskLine(task) {
  return h('li', null, entity('task'),
    h('span.grow.stack-tight', null, h('span.small', null, task.title),
      h('span.tiny.quiet', null, TASK_KIND[task.kind], task.held_by && `，${connectionName(task.held_by.label)}`, task.lease_until && ['，', TEXT.until, ' ', timeAgo(task.lease_until)])),
    h('span.small', null, mark(TASK_STATUS[task.status])));
}

const drawTasks = ({ tasks }) => (tasks.length ? h('div.scroll', { 'data-scroll': TEXT.tasks }, rows(tasks.map(taskLine), { tight: true })) : emptyState({ text: TEXT.noTasks }));

export function logTabs(ctx, data) {
  const list = h('div.log-panel');
  const redraw = () => fill(list, drawLog(ctx, data));
  redraw();
  return tabs({
    label: TEXT.label, selected: ctx.query.tab,
    items: [
      { id: 'log', label: TEXT.log, draw: () => list, tools: () => !isEpisode(data.world) && roundFilter(ctx, data, redraw) },
      { id: 'tasks', label: TEXT.tasks, count: data.tasks.length, draw: () => drawTasks(data), tools: () => data.tasks.length > 0 && button(TEXT.openTasks, { small: true, href: '#/tasks' }) },
    ],
    onSelect: (tab) => ctx.setQuery({ tab }),
  });
}
