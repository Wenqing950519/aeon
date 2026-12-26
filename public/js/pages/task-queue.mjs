// The queue: tasks waiting, being done and finished, side by side, with how they were finished.
import { describeAction, withNames } from '../activity.mjs';
import { miniBars, segmentBar } from '../charts.mjs';
import { button, choice, emptyState, filterSelect, mark, pageFrame, panel, rows, tile, tiles } from '../components.mjs';
import { openDrawer } from '../overlay.mjs';
import { countPerDay, countPerHour } from '../time-series.mjs';
import { h, timeAgo, UNKNOWN } from '../ui.mjs';
import { ACTOR_COLOR, TASK_KIND, TASK_STATUS, VIA } from '../words.mjs';
import { openTaskForm } from './task-form.mjs';
import { holdText, isDone, isHeld, isWaiting, minutesLeft, taskFace, taskTitle, viaOf } from './task-words.mjs';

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
    returned: '超過時間被放回', times: '次',
    recent: '最近完成', days: '14 天，每天一條', hours: '24 小時，每小時一條',
  },
  none: { open: '沒有任務在等。', claimed: '現在沒有 AI 在做任務。', done: '還沒有完成的任務。' },
  tidy: '等你更新記憶',
  paste: '手動轉貼',
  place: ({ kind, round, world_name: world }) => `${TASK_KIND[kind]}，第 ${round} 回合，${world}`,
  returned: (count) => `被放回 ${count} 次`,
  heldBy: (key) => `由「${key}」領走`,
  tool: (name, model) => `工具 ${name}，模型 ${model}`,
  steps: (count) => `做了 ${count} 步`,
  pastedFrom: (name) => `手動轉貼，${name}`,
  doneBy: (label) => `AI 連線「${label}」`,
};

const KIND_COLOR = { turn: 'var(--resident)', host: 'var(--world)', assignment: 'var(--task)' };
const COLUMNS = ['open', 'claimed', 'done'];
const CLOSED = ['cancelled', 'skipped'];

async function load(ctx) {
  const [{ tasks }, { residents }, { worlds, attention }] = await Promise.all([ctx.api.get('/tasks'), ctx.api.get('/residents'), ctx.readOverview()]);
  const tidied = new Set(attention.filter(({ kind }) => kind === 'memory_tidy').map(({ task_id: id }) => id));
  return {
    tasks: tasks.map((task) => ({ ...task, minutes: minutesLeft(task), needsAdmin: tidied.has(task.id) })),
    colors: Object.fromEntries(residents.map(({ id, color }) => [id, color])),
    worlds: worlds.map(({ id, name }) => ({ value: id, label: name })),
    filter: { world: ctx.query.world ?? '', kind: ctx.query.kind ?? '' },
  };
}

// ---- The strip on top ----

const DAY = 86_400_000;

// Finished tasks per hour while everything happened within a day, otherwise per day.
function finishedOverTime(done) {
  const times = done.map(({ updated_at: at }) => at);
  const byDay = times.some((at) => new Date(at) < Date.now() - DAY);
  const items = byDay ? countPerDay(times) : countPerHour(times);
  return { byDay, items: items.map((item) => ({ ...item, color: 'var(--done)' })) };
}

const shares = (names, colors, tasks, keyOf) => Object.entries(names).map(([key, label]) => ({ label, color: colors[key], value: tasks.filter((task) => keyOf(task) === key).length }));

function strip(tasks) {
  const words = TEXT.tiles;
  const done = tasks.filter(isDone);
  const active = tasks.filter((task) => isWaiting(task) || isHeld(task));
  const time = finishedOverTime(done);
  return tiles(
    tile({ label: words.open, about: 'task', value: active.length, unit: words.unit, note: words.kinds, span: 1.2, chart: segmentBar(shares(TASK_KIND, KIND_COLOR, active, ({ kind }) => kind), { label: words.kinds }) }),
    tile({ label: words.done, value: done.length, unit: words.unit, note: words.how, span: 1.4, chart: segmentBar(shares(VIA, ACTOR_COLOR, done, viaOf), { label: words.how }) }),
    tile({ label: words.returned, value: tasks.reduce((sum, { expiries }) => sum + expiries, 0), unit: words.times, span: 0.8 }),
    tile({
      label: words.recent, value: time.items.reduce((sum, { value }) => sum + value, 0), unit: words.unit, span: 1.6,
      note: time.byDay ? words.days : words.hours, chart: miniBars(time.items, { label: words.recent, unit: ` ${words.unit}` }),
    }),
  );
}

// ---- One line of a column ----

function outcome({ result, people }) {
  const { action, steps, ruling, report } = result ?? {};
  if (steps) return TEXT.steps(steps.length);
  if (action) return describeAction(action, people);
  return ruling ? withNames(ruling.public, people) : report?.summary;
}

function authorOf({ done_by: { via, label, client } }) {
  if (via === 'ai') return TEXT.doneBy(label);
  return via === 'paste' && client ? TEXT.pastedFrom(client) : VIA[via];
}

const doneNote = (task) => [
  task.needsAdmin && h('span.task-note', null, mark({ label: TEXT.tidy, mark: 'attention', tone: 'amber' })),
  h('span.task-note.clip', null, outcome(task)),
  h('span.task-note.quiet.row', null, h('span.clip', null, authorOf(task)), h('span.push', null, timeAgo(task.updated_at))),
];

const heldNote = ({ held_by: holder, minutes }) => [
  h('span.task-note.clip', null, TEXT.heldBy(holder.label)),
  h('span.task-note.quiet.clip', null, TEXT.tool(holder.client ?? UNKNOWN, holder.model ?? UNKNOWN)),
  h('span.task-note', null, holdText(minutes)),
];

function notes(task) {
  if (isHeld(task)) return heldNote(task);
  if (isDone(task)) return doneNote(task);
  if (isWaiting(task)) return task.expiries > 0 && h('span.task-note', null, TEXT.returned(task.expiries));
  return h('span.task-note', null, mark(TASK_STATUS[task.status]));
}

function taskRow(task, data) {
  return h('li.task-row', null,
    h('a.task-link', { href: `#/tasks/${task.id}`, 'data-focus': task.id },
      taskFace(task, data.colors),
      h('span.task-lines', null,
        h('span.clip.strong', null, taskTitle(task)),
        h('span.task-note.quiet.clip', null, task.world_id ? TEXT.place(task) : TASK_KIND[task.kind]),
        notes(task))),
    isWaiting(task) && button(TEXT.paste, { small: true, href: `#/tasks/${task.id}` }));
}

function column(status, tasks, data) {
  const items = tasks.filter((task) => task.status === status);
  return panel({
    title: TASK_STATUS[status].label, scroll: true, tools: [h('span.num.quiet', null, items.length)],
    body: items.length ? rows(items.map((task) => taskRow(task, data))) : emptyState({ text: TEXT.none[status] }),
  });
}

// ---- Page ----

function filters(ctx, data, closed) {
  const { worlds, filter } = data;
  const pick = (change) => { ctx.setQuery(change); ctx.refresh(); };
  const select = filterSelect({ label: TEXT.worldFilter, value: filter.world, options: [{ value: '', label: TEXT.allWorlds }, ...worlds], onChange: (world) => pick({ world }) });
  const kinds = [{ value: '', label: TEXT.allKinds }, ...Object.entries(TASK_KIND).map(([value, label]) => ({ value, label }))];
  return h('div.row', null, select,
    choice({ label: TEXT.kindFilter, options: kinds, value: filter.kind, onChange: (kind) => pick({ kind }) }),
    closed.length > 0 && h('span.push', null, button(TEXT.closed(closed.length), { variant: 'quiet', small: true, onclick: () => openClosed(closed, data) })));
}

const openClosed = (closed, data) => openDrawer({ title: TEXT.closedTitle, body: rows(closed.map((task) => taskRow(task, data))) });

function draw(ctx, loaded) {
  const add = button(TEXT.add, { variant: 'primary', icon: 'add', onclick: (node) => ctx.act(node, () => openTaskForm(ctx)) });
  if (!loaded.tasks.length) return pageFrame({ title: TEXT.title, body: emptyState({ page: true, title: TEXT.empty, text: TEXT.emptyText, action: add }) });
  const { filter } = loaded;
  const shown = loaded.tasks.filter((task) => (!filter.world || task.world_id === filter.world) && (!filter.kind || task.kind === filter.kind));
  const closed = shown.filter(({ status }) => CLOSED.includes(status));
  return pageFrame({
    title: TEXT.title,
    actions: [add],
    body: h('div.task-queue', null, strip(shown), filters(ctx, loaded, closed), h('div.task-columns', null, COLUMNS.map((status) => column(status, shown, loaded)))),
  });
}

export const taskQueue = (ctx) => ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) });
