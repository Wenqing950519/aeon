// The queue: tasks waiting, being done and finished, side by side, with how they were finished.
import { miniBars, segmentBar } from '../charts.mjs';
import { button, choice, emptyState, filterSelect, mark, pageFrame, panel, rows, tile, tiles } from '../components.mjs';
import { countPerDay, countPerHour, momentsOf } from '../time-series.mjs';
import { h, timeAgo, UNKNOWN } from '../ui.mjs';
import { ACTOR_COLOR, TASK_KIND, TASK_STATUS, VIA, connectionName } from '../words.mjs';
import { designButton } from './design-import.mjs';
import { openTaskForm } from './task-form.mjs';
import { listPager, openList, readTasks, turnTo } from './paging.mjs';
import { holdText, isDone, isHeld, isWaiting, minutesLeft, taskFace, taskOutcome, taskTitle, whoDoes } from './task-words.mjs';

const TEXT = {
  title: '任務',
  add: '交辦一件任務',
  empty: '還沒有任務',
  emptyText: '世界開始後，每位居民的決定會變成任務。你也可以自己交辦一件。',
  allWorlds: '所有世界',
  worldFilter: '只看哪個世界',
  kindFilter: '只看哪種任務',
  allKinds: '全部',
  closed: (count) => `取消與略過 ${count} 件`,
  closedTitle: '取消與略過的任務',
  tiles: {
    open: '還沒做完', kinds: '依種類', unit: '件', done: '完成', how: '怎麼完成的',
    returned: '超過時間', left: '還沒做完的',
    recent: '最近完成', days: '14 天，每天一條', hours: '24 小時，每小時一條',
  },
  none: { open: '沒有任務在等。', claimed: '現在沒有 AI 在做任務。', done: '還沒有完成的任務。' },
  tidy: '等你更新記憶',
  paste: '貼一次', pasteFull: '用聊天 AI 貼一次',
  place: ({ kind, round, world_name: world }) => `${TASK_KIND[kind]}，第 ${round} 回合，${world}`,
  returned: (count) => `被放回 ${count} 次`,
  heldBy: (connection) => `由${connection}領走`, connection: (label) => `「${label}」`,
  tool: (name, model) => `工具 ${name}，模型 ${model}`,
  pastedFrom: (name) => `用聊天 AI 貼一次，${name}`,
  doneBy: (label) => `AI 連線「${label}」`,
};

const sum = (values) => values.reduce((total, value) => total + value, 0);
const countAll = ({ unfinished, finished, closed }) => sum([...Object.values(unfinished), ...Object.values(finished), closed]);

const KIND_COLOR = { turn: 'var(--resident)', host: 'var(--world)', assignment: 'var(--task)' };
const COLUMNS = ['open', 'claimed', 'done'];

async function load(ctx) {
  const { world, kind, open, claimed, done } = ctx.query;
  const [{ columns, stats, helpers }, { worlds }] = await Promise.all([ctx.api.get('/tasks/board', { query: { world, kind, open, claimed, done } }), ctx.api.get('/worlds/names')]);
  return {
    columns: Object.fromEntries(COLUMNS.map((status) => [status, { ...columns[status], tasks: columns[status].tasks.map((task) => ({ ...task, minutes: minutesLeft(task) })) }])),
    stats, helpers,
    isEmpty: !world && !kind && countAll(stats) === 0,
    worlds: worlds.map(({ id, name }) => ({ value: id, label: name })),
    filter: { world: world ?? '', kind: kind ?? '' },
  };
}

// ---- The strip on top ----

const DAY = 86_400_000;

// Finished tasks per hour while everything happened within a day, otherwise per day.
function finishedOverTime(hours) {
  const moments = momentsOf(hours);
  const byDay = moments.some(({ at }) => new Date(at) < Date.now() - DAY);
  const items = byDay ? countPerDay(moments) : countPerHour(moments);
  return { byDay, items: items.map((item) => ({ ...item, color: 'var(--done)' })) };
}

const shares = (names, colors, counts) => Object.entries(names).map(([key, label]) => ({ label, color: colors[key], value: counts[key] ?? 0 }));

function strip({ unfinished, finished, returned, hours }) {
  const words = TEXT.tiles;
  const time = finishedOverTime(hours);
  return tiles(
    tile({ label: words.open, about: 'task', value: sum(Object.values(unfinished)), unit: words.unit, note: words.kinds, span: 1.2, chart: segmentBar(shares(TASK_KIND, KIND_COLOR, unfinished), { label: words.kinds }) }),
    tile({ label: words.done, value: sum(Object.values(finished)), unit: words.unit, note: words.how, span: 1.4, chart: segmentBar(shares(VIA, ACTOR_COLOR, finished), { label: words.how }) }),
    tile({ label: words.returned, value: returned, unit: words.unit, note: words.left, span: 0.8 }),
    tile({
      label: words.recent, value: sum(time.items.map(({ value }) => value)), unit: words.unit, span: 1.6,
      note: time.byDay ? words.days : words.hours, chart: miniBars(time.items, { label: words.recent, unit: ` ${words.unit}`, isAlone: true }),
    }),
  );
}

// ---- One line of a column ----

function authorOf({ done_by: { via, label, client } }) {
  if (via === 'ai') return connectionName(label, TEXT.doneBy);
  return via === 'paste' && client ? TEXT.pastedFrom(client) : VIA[via];
}

const doneNote = (task) => [
  task.review === 'pending' && h('span.task-note', null, mark({ label: TEXT.tidy, mark: 'attention', tone: 'amber' })),
  h('span.task-note.clip', null, taskOutcome(task)),
  h('span.task-note.quiet.row', null, h('span.clip', null, authorOf(task)), h('span.push', null, timeAgo(task.updated_at))),
];

const heldNote = ({ held_by: holder, minutes }) => [
  h('span.task-note.clip', null, TEXT.heldBy(connectionName(holder.label, TEXT.connection))),
  h('span.task-note.quiet.clip', null, TEXT.tool(holder.client ?? UNKNOWN, holder.model ?? UNKNOWN)),
  h('span.task-note', null, holdText(minutes)),
];

function notes(task) {
  if (isHeld(task)) return heldNote(task);
  if (isDone(task)) return doneNote(task);
  if (isWaiting(task)) return task.expiries > 0 && h('span.task-note', null, TEXT.returned(task.expiries));
  return h('span.task-note', null, mark(TASK_STATUS[task.status]));
}

const pasteLink = ({ id }, label = TEXT.paste) => button(label, { small: true, title: TEXT.pasteFull, href: `#/tasks/${id}` });

function taskRow(task) {
  return h('li.task-row', null,
    h('a.task-link', { href: `#/tasks/${task.id}`, 'data-focus': task.id },
      taskFace(task),
      h('span.task-lines', null,
        h('span.clip.strong', null, taskTitle(task)),
        h('span.task-note.quiet.clip', null, task.world_id ? TEXT.place(task) : TASK_KIND[task.kind]),
        notes(task))),
    isWaiting(task) && pasteLink(task));
}

// ---- Page ----

function column(ctx, status, list) {
  const { label } = TASK_STATUS[status];
  return panel({
    title: label, scroll: true, tools: [listPager(ctx, { name: status, label, list, shown: list.tasks.length })],
    body: list.tasks.length ? rows(list.tasks.map(taskRow)) : emptyState({ text: TEXT.none[status] }),
  });
}

const openClosed = (ctx, filter) => openList(ctx, {
  title: TEXT.closedTitle,
  read: (from) => readTasks(ctx, { ...filter, status: 'closed', from }),
  draw: (tasks) => rows(tasks.map(taskRow)),
});

// A new filter starts at the top of every list.
function filters(ctx, { worlds, filter, stats: { closed } }) {
  const pick = (change) => turnTo(ctx, { ...change, open: null, claimed: null, done: null });
  const select = filterSelect({ label: TEXT.worldFilter, value: filter.world, options: [{ value: '', label: TEXT.allWorlds }, ...worlds], onChange: (world) => pick({ world }) });
  const kinds = [{ value: '', label: TEXT.allKinds }, ...Object.entries(TASK_KIND).map(([value, label]) => ({ value, label }))];
  return h('div.row', null, select,
    choice({ label: TEXT.kindFilter, options: kinds, value: filter.kind, onChange: (kind) => pick({ kind }) }),
    closed > 0 && h('span.push', null, button(TEXT.closed(closed), { variant: 'quiet', small: true, onclick: () => openClosed(ctx, filter) })));
}

// Above the lists: whether an AI will come for what waits, and what a person can do when none will.
const comes = ({ helpers, columns: { open: { tasks: [first] } } }) => whoDoes(helpers, { others: first && [pasteLink(first, TEXT.pasteFull)] });

function draw(ctx, data) {
  const add = button(TEXT.add, { variant: 'primary', icon: 'add', onclick: (node) => ctx.act(node, () => openTaskForm(ctx)) });
  const actions = [designButton(ctx), add];
  if (data.isEmpty) return pageFrame({ title: TEXT.title, body: emptyState({ page: true, title: TEXT.empty, text: TEXT.emptyText, action: h('div.row', null, actions) }) });
  return pageFrame({
    title: TEXT.title,
    actions,
    body: h('div.task-queue', null, strip(data.stats), h('div.stack', null, comes(data), filters(ctx, data)), h('div.task-columns', null, COLUMNS.map((status) => column(ctx, status, data.columns[status])))),
  });
}

export const taskQueue = (ctx) => ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) });
