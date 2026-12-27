// One resident: who they are, what they remember, what they want to remember, and what they have done.
import { segmentBar } from '../charts.mjs';
import { avatar, button, emptyState, facts, loading, mark, pageFrame, tabs, tile, tiles } from '../components.mjs';
import { confirmAction } from '../overlay.mjs';
import { isEpisode, outcomeLegend, personTrack } from '../rounds.mjs';
import { isResearch } from '../space.mjs';
import { firstDay, nameDays, taskTrack } from '../time-series.mjs';
import { formatDate, formatMoment, formatNumber, h } from '../ui.mjs';
import { WORLD_STATUS } from '../words.mjs';
import { pagerRow, turnTo } from './paging.mjs';
import { editResident } from './resident-form.mjs';
import { copyNote, labTab } from './resident-lab.mjs';
import { ledgerTab } from './resident-ledger.mjs';
import { decidedLesson, lessonCard, lessonParts } from './resident-lessons.mjs';
import { handoffs, lifeTab } from './resident-life.mjs';
import { startExploration } from './life-start.mjs';
import { memoryTab, versionsTab } from './resident-memory.mjs';
import { residentRounds } from './round-list.mjs';
import { taskOutcome } from './task-words.mjs';

const TEXT = {
  title: '居民', back: '所有居民', demo: '示範居民', retired: '已退休', edit: '修改資料', log: '他的活動紀錄',
  persona: '個性', core: '核心', coreNote: '只有管理員能改', role: '角色', values: '在意什麼', boundaries: '底線', unset: '沒有寫',
  joined: '加入', review: '心得', automatic: '符合條件的自動通過。即時網頁、社群回覆與可疑內容等你審核。', manual: '每一條都等你審核',
  retire: '讓這位居民退休', retireTitle: (name) => `要讓${name}退休嗎？`, retireText: '退休後不能再加入世界或接任務，也不能復職。記憶和紀錄都會留著。', retireDone: '這位居民退休了。', busy: (name) => `「${name}」結束後才能退休。`,
  memory: '記憶', memoryUnit: (limit) => `/ ${limit} 條`, used: '用掉', left: '還能記', tasks: '任務', taskUnit: '件完成', taskNote: '最近 14 天', lessons: '心得', lessonUnit: '條待審',
  sections: '居民資料', versions: '記憶的變化', history: '經歷',
  noLessons: '還沒有心得。居民做完任務後可以寫下一句學習。', decided: '審過的',
  noHistory: '還沒有經歷。把這位居民加進一個世界，就會開始累積。', openWorld: '開一個世界', worldRounds: (name) => `在${name}每回合做了什麼`, noRounds: '不分回合', roundLabel: (round) => `第 ${round} 回合`, did: '做過的事', reported: (title) => `交回「${title}」的報告`, taskCount: (value) => `${value} 件任務`, noWork: '還沒做過任務。',
};
// What a tab needs beyond the resident. Only the open one is read.
const PARTS = {
  ledger: ({ api }, path) => api.get(path + '/ledger'),
  versions: ({ api, query: { from } }, path) => api.get(`${path}/versions`, { query: { from } }),
  lessons: async ({ api, query: { from, decided }, params: { id } }) => {
    const read = (status, start) => api.get('/lessons', { query: { resident: id, status, from: start } });
    const [waiting, reviewed] = await Promise.all([read('pending', from), read('decided', decided)]);
    return { waiting, reviewed };
  },
  history: async ({ api, query: { from }, params: { id } }, path) => {
    const [{ worlds }, done] = await Promise.all([api.get(`${path}/worlds`), api.get('/tasks', { query: { resident: id, status: 'done', from } })]);
    return { worlds, done };
  },
  lab: ({ api }, path) => api.get(`${path}/snapshots`),
};

async function load(ctx) {
  const path = `/residents/${ctx.params.id}`;
  const detail = await ctx.api.get(path, { query: { since: firstDay() } });
  const { tab, before, preference, step } = ctx.query;
  const [life, part] = await Promise.all([
    !detail.research && (!isResearch || tab === 'lab') && ctx.api.get(`${path}/life`, { query: { before, preference, step } }),
    PARTS[tab]?.(ctx, path),
  ]);
  return { ...detail, ...life, days: nameDays(detail.days), isRetired: detail.resident.status === 'retired', tab, part };
}

// ---- Who they are ----

async function retire(ctx, resident, node) {
  if (!await confirmAction({ title: TEXT.retireTitle(resident.name), text: TEXT.retireText, action: TEXT.retire, danger: true })) return;
  await ctx.act(node, () => ctx.api.post(`/residents/${resident.id}/retire`), { done: TEXT.retireDone });
}

function identity(ctx, data) {
  const { resident, worlds, isRetired, research } = data;
  const { persona, core, demo, created_at: created, auto_approve: automatic } = resident;
  const unfinished = worlds.find(({ status }) => status !== 'finished');
  return h('aside.identity', null,
    h('div.scroll.stack', { 'data-scroll': 'identity' },
      h('div.row', null, avatar(resident, { size: 'xl', away: isRetired }), h('div.small.soft', null, demo && h('p', null, TEXT.demo), isRetired && h('p', null, TEXT.retired), h('p', null, `${formatDate(created)} ${TEXT.joined}`))),
      copyNote(research),
      h('section', null, h('h2', null, TEXT.persona), h('p.prose.soft', null, persona || TEXT.unset)),
      h('section.core', null, h('header.row-wide', null, h('h2', null, TEXT.core), h('span.tiny.quiet', null, TEXT.coreNote)), facts(['role', 'values', 'boundaries'].map((field) => [TEXT[field], core[field] || TEXT.unset]))),
      h('section', null, h('h2', null, TEXT.review), h('p.small.soft', null, automatic ? TEXT.automatic : TEXT.manual)),
      !isResearch && handoffs(ctx, data)),
    !isRetired && !research && h('footer', null,
      button(TEXT.retire, { icon: 'retire', small: true, variant: 'quiet', disabled: Boolean(unfinished), onclick: (node) => retire(ctx, resident, node) }),
      unfinished && h('p.tiny.quiet', null, TEXT.busy(unfinished.name))));
}

function strip({ memory, memory_limit: limit, counts, days }) {
  const count = memory.items.length;
  const space = [{ label: TEXT.used, value: count, color: 'var(--resident)' }, { label: TEXT.left, value: Math.max(0, limit - count), color: 'var(--line-2)' }];
  return tiles(
    tile({ label: TEXT.memory, about: 'resident', value: count, unit: TEXT.memoryUnit(formatNumber(limit)), chart: segmentBar(space, { label: TEXT.memory }) }),
    tile({ label: TEXT.tasks, about: 'task', value: counts.tasks_done, unit: TEXT.taskUnit, note: TEXT.taskNote, chart: taskTrack(days, { isAlone: true }), span: 1.2 }),
    tile({ label: TEXT.lessons, about: 'lesson', value: counts.lessons.pending, unit: TEXT.lessonUnit, chart: segmentBar(lessonParts(counts.lessons), { label: TEXT.lessons }), span: 1.1 }),
  );
}

// ---- Tabs ----

function lessonsTab(ctx, { isRetired }, { waiting, reviewed }) {
  if (!waiting.total && !reviewed.total) return emptyState({ text: TEXT.noLessons });
  const pages = (name, label, list) => pagerRow(ctx, { name, label, list, shown: list.lessons.length });
  return h('div.scroll', { 'data-scroll': 'lessons' },
    waiting.total > 0 && [h('ul', null, waiting.lessons.map((lesson) => lessonCard(ctx, lesson, { isClosed: isRetired }))), pages('from', TEXT.lessons, waiting)],
    reviewed.total > 0 && [h('h3.sub-head', null, TEXT.decided), h('ul', null, reviewed.lessons.map((lesson) => decidedLesson(ctx, lesson, { isClosed: isRetired }))), pages('decided', TEXT.decided, reviewed)]);
}

// The chart shows the latest rounds at a glance. All of them, and what was decided, are behind the button.
const worldLine = (ctx, resident) => (world) => h('div.joined-world', null,
  h('a.stack.joined-name', { href: `#/worlds/${world.id}` }, h('span.strong.clip', null, world.name), h('span.small', null, mark(WORLD_STATUS[world.status]))),
  isEpisode(world) ? h('span.small.quiet', null, TEXT.noRounds) : personTrack(world, world.rounds, { label: TEXT.worldRounds(world.name), height: 28 }),
  h('span.small.soft', null, TEXT.taskCount(formatNumber(world.tasks_done))),
  world.rounds.length > 0 && !isEpisode(world) && residentRounds(ctx, resident, world));

const deed = (task) => h('li.deed', null,
  h('span.num.small.quiet', null, formatMoment(task.updated_at)),
  h('a.deed-link', { href: `#/tasks/${task.id}` }, task.kind === 'assignment' ? TEXT.reported(task.title) : taskOutcome(task)),
  h('span.small.quiet', null, task.world_id && `${task.world_name} ${TEXT.roundLabel(task.round)}`));

function historyTab(ctx, resident, { worlds, done }) {
  if (!worlds.length && !done.total) return emptyState({ text: TEXT.noHistory, action: button(TEXT.openWorld, { href: '#/worlds?new=1' }) });
  return h('div.scroll', { 'data-scroll': 'history' },
    worlds.length > 0 && outcomeLegend(),
    worlds.map(worldLine(ctx, resident)),
    h('h3.sub-head', null, TEXT.did),
    !done.total && h('p.small.quiet', null, TEXT.noWork),
    h('ul', null, done.tasks.map(deed)),
    pagerRow(ctx, { name: 'from', label: TEXT.did, list: done, shown: done.tasks.length }));
}

function draw(ctx, data) {
  const { resident, memory, counts, isRetired, research } = data;
  const view = research && !research.learning ? { ...data, isRetired: true } : data;
  // A tab that was just opened waits for its own part.
  const whenRead = (id, show) => () => (data.tab === id ? show(data.part) : loading());
  ctx.setTitle(resident.name);
  return pageFrame({
    title: research ? `${resident.name} · 研究副本` : resident.name,
    crumb: { label: TEXT.back, href: '#/residents' },
    actions: research ? [] : [
      button(TEXT.log, { variant: 'quiet', href: `#/activity?resident=${resident.id}` }),
      !isRetired && button(TEXT.edit, { icon: 'edit', onclick: () => editResident(ctx, resident) }),
    ],
    body: h('div.resident', null, identity(ctx, data), h('div.resident-main', null, strip(data), tabs({
      label: TEXT.sections,
      selected: data.tab,
      onSelect: (tab) => turnTo(ctx, { tab, from: null, decided: null }),
      items: [
        ...research || isResearch ? [] : [{ id: 'life', label: '活動', draw: () => lifeTab(ctx, data) }],
        { id: 'memory', label: TEXT.memory, count: memory.items.length, draw: () => memoryTab(ctx, view) },
        { id: 'versions', label: TEXT.versions, count: counts.versions, draw: whenRead('versions', (list) => versionsTab(ctx, view, list)) },
        { id: 'lessons', label: TEXT.lessons, count: counts.lessons.pending, draw: whenRead('lessons', (lists) => lessonsTab(ctx, view, lists)) },
        { id: 'ledger', label: '信念與印象', draw: whenRead('ledger', ledgerTab) },
        { id: 'history', label: '世界經歷', draw: whenRead('history', (part) => historyTab(ctx, resident, part)) },
        ...research ? [] : [{ id: 'lab', label: '比較', draw: whenRead('lab', (part) => labTab(ctx, { ...data, ...part })) }],
      ],
    }))),
  });
}

export default {
  id: 'resident',
  parent: 'residents',
  route: '/residents/:id',
  title: TEXT.title,
  styles: 'residents',
  render(ctx) {
    if (!isResearch && ctx.query.choose) startExploration(ctx, ctx.params.id, { isChat: true });
    return ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) });
  },
};
