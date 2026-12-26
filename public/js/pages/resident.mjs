// One resident: who they are, what they remember, what they want to remember, and what they have done.
import { segmentBar } from '../charts.mjs';
import { avatar, button, emptyState, facts, mark, pageFrame, tabs, tile, tiles } from '../components.mjs';
import { confirmAction } from '../overlay.mjs';
import { outcomeLegend, personTrack } from '../rounds.mjs';
import { formatDate, formatMoment, formatNumber, h } from '../ui.mjs';
import { WORLD_STATUS } from '../words.mjs';
import { readWork, tasksPerDay, taskTrack } from './resident-data.mjs';
import { editResident } from './resident-form.mjs';
import { decidedLesson, lessonCard, lessonParts, namesOf, sortQueue } from './resident-lessons.mjs';
import { memoryTab, versionsTab } from './resident-memory.mjs';

const TEXT = {
  title: '居民', back: '所有居民', demo: '示範居民', retired: '已退休', edit: '修改資料',
  persona: '個性', core: '核心', coreNote: '只有管理員能改', role: '角色', values: '在意什麼', boundaries: '底線', unset: '沒有寫',
  joined: '加入', review: '心得', automatic: '自動通過，可疑的等你審核', manual: '每一條都等你審核',
  retire: '讓這位居民退休', retireTitle: (name) => `要讓${name}退休嗎？`, retireText: '退休後不能再加入世界或接任務，也不能復職。記憶和紀錄都會留著。', retireDone: '這位居民退休了。', busy: (name) => `「${name}」結束後才能退休。`,
  memory: '記憶', memoryUnit: (limit) => `/ ${limit} 條`, used: '用掉', left: '還能記', tasks: '任務', taskUnit: '件完成', taskNote: '最近 14 天', lessons: '心得', lessonUnit: '條待審',
  sections: '居民資料', versions: '記憶的每一版', history: '經歷',
  noLessons: '還沒有心得。居民做完任務後可以寫下一句學習。', decided: '審過的',
  noHistory: '還沒有經歷。把這位居民加進一個世界，就會開始累積。', openWorld: '開一個世界', worldRounds: (name) => `在${name}每回合做了什麼`, roundLabel: (round) => `第 ${round} 回合`, did: '做過的事', taskCount: (value) => `${value} 件任務`, noWork: '還沒做過任務。',
};
const RECENT = 80;

async function load(ctx) {
  const path = `/residents/${ctx.params.id}`;
  const [overview, detail, { keys }] = await Promise.all([ctx.readOverview(), ctx.api.get(path), ctx.api.get('/keys')]);
  const joined = detail.worlds.map(({ id }) => id);
  const work = await readWork(overview.worlds.filter(({ id }) => joined.includes(id)));
  const worldNames = namesOf(overview.worlds);
  const lessons = detail.lessons.map((lesson) => ({ ...lesson, world_name: worldNames[lesson.source.world_id] }));
  return {
    ...detail,
    lessons, worldNames,
    pending: sortQueue(lessons.filter(({ status }) => status === 'pending')),
    isRetired: detail.resident.status === 'retired',
    keyNames: namesOf(keys, 'label'),
    work: work.filter(({ resident }) => resident === detail.resident.id),
  };
}

// ---- Who they are ----

async function retire(ctx, resident, node) {
  if (!await confirmAction({ title: TEXT.retireTitle(resident.name), text: TEXT.retireText, action: TEXT.retire, danger: true })) return;
  await ctx.act(node, () => ctx.api.post(`/residents/${resident.id}/retire`), { done: TEXT.retireDone });
}

function identity(ctx, { resident, worlds, isRetired }) {
  const { persona, core, demo, created_at: created, auto_approve: automatic } = resident;
  const unfinished = worlds.find(({ status }) => status !== 'finished');
  return h('aside.identity', null,
    h('div.scroll.stack', { 'data-scroll': 'identity' },
      h('div.row', null, avatar(resident, { size: 'xl', away: isRetired }), h('div.small.soft', null, demo && h('p', null, TEXT.demo), isRetired && h('p', null, TEXT.retired), h('p', null, `${formatDate(created)} ${TEXT.joined}`))),
      h('section', null, h('h2', null, TEXT.persona), h('p.prose.soft', null, persona)),
      h('section.core', null, h('header.row-wide', null, h('h2', null, TEXT.core), h('span.tiny.quiet', null, TEXT.coreNote)), facts(['role', 'values', 'boundaries'].map((field) => [TEXT[field], core[field] || TEXT.unset]))),
      h('section', null, h('h2', null, TEXT.review), h('p.small.soft', null, automatic ? TEXT.automatic : TEXT.manual))),
    !isRetired && h('footer', null,
      button(TEXT.retire, { icon: 'retire', small: true, variant: 'quiet', disabled: Boolean(unfinished), onclick: (node) => retire(ctx, resident, node) }),
      unfinished && h('p.tiny.quiet', null, TEXT.busy(unfinished.name))));
}

function strip({ memory, memory_limit: limit, lessons, pending, work }) {
  const count = memory.items.length;
  const decided = (wanted) => lessons.filter(({ status }) => status === wanted).length;
  const space = [{ label: TEXT.used, value: count, color: 'var(--resident)' }, { label: TEXT.left, value: Math.max(0, limit - count), color: 'var(--line-2)' }];
  return tiles(
    tile({ label: TEXT.memory, about: 'resident', value: count, unit: TEXT.memoryUnit(formatNumber(limit)), chart: segmentBar(space, { label: TEXT.memory }) }),
    tile({ label: TEXT.tasks, about: 'task', value: work.filter(({ isTask }) => isTask).length, unit: TEXT.taskUnit, note: TEXT.taskNote, chart: taskTrack(tasksPerDay(work)), span: 1.2 }),
    tile({ label: TEXT.lessons, about: 'lesson', value: pending.length, unit: TEXT.lessonUnit, chart: segmentBar(lessonParts({ pending: pending.length, approved: decided('approved'), rejected: decided('rejected') }), { label: TEXT.lessons }), span: 1.1 }),
  );
}

// ---- Tabs ----

function lessonsTab(ctx, { lessons, pending, keyNames, isRetired }) {
  if (!lessons.length) return emptyState({ text: TEXT.noLessons });
  const decided = lessons.filter(({ status }) => status !== 'pending').toSorted((left, right) => right.reviewed_at.localeCompare(left.reviewed_at));
  return h('div.scroll', { 'data-scroll': 'lessons' },
    pending.length > 0 && h('ul', null, pending.map((lesson) => lessonCard(ctx, lesson, { keyNames, isRetired }))),
    decided.length > 0 && [h('h3.sub-head', null, TEXT.decided), h('ul', null, decided.map((lesson) => decidedLesson(lesson, keyNames)))]);
}

function worldLine(world, work) {
  const entries = work.filter((entry) => entry.world === world.id);
  return h('a.joined-world', { href: `#/worlds/${world.id}` },
    h('span.stack.joined-name', null, h('span.strong.clip', null, world.name), h('span.small', null, mark(WORLD_STATUS[world.status]))),
    personTrack(world, entries, { label: TEXT.worldRounds(world.name), height: 28 }),
    h('span.small.soft', null, TEXT.taskCount(formatNumber(entries.filter(({ isTask }) => isTask).length))));
}

function historyTab({ worlds, work, worldNames }) {
  if (!worlds.length && !work.length) return emptyState({ text: TEXT.noHistory, action: button(TEXT.openWorld, { href: '#/worlds?new=1' }) });
  const recent = work.slice(-RECENT).toReversed();
  return h('div.scroll', { 'data-scroll': 'history' },
    worlds.length > 0 && outcomeLegend(),
    worlds.toReversed().map((world) => worldLine(world, work)),
    h('h3.sub-head', null, TEXT.did),
    !recent.length && h('p.small.quiet', null, TEXT.noWork),
    h('ul', null, recent.map(({ at, text, world, round }) => h('li.deed', null,
      h('span.num.small.quiet', null, formatMoment(at)), h('span', null, text), h('span.small.quiet', null, world && `${worldNames[world]} ${TEXT.roundLabel(round)}`)))));
}

function draw(ctx, data) {
  const { resident, memory, versions, pending, isRetired } = data;
  ctx.setTitle(resident.name);
  return pageFrame({
    title: resident.name,
    crumb: { label: TEXT.back, href: '#/residents' },
    actions: isRetired ? [] : [button(TEXT.edit, { icon: 'edit', onclick: () => editResident(ctx, resident) })],
    body: h('div.resident', null, identity(ctx, data), h('div.resident-main', null, strip(data), tabs({
      label: TEXT.sections,
      selected: ctx.query.tab,
      onSelect: (tab) => ctx.setQuery({ tab }),
      items: [
        { id: 'memory', label: TEXT.memory, count: memory.items.length, draw: () => memoryTab(ctx, data) },
        { id: 'versions', label: TEXT.versions, count: versions.length, draw: () => versionsTab(ctx, data) },
        { id: 'lessons', label: TEXT.lessons, count: pending.length, draw: () => lessonsTab(ctx, data) },
        { id: 'history', label: TEXT.history, draw: () => historyTab(data) },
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
  render: (ctx) => ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) }),
};
