// 居民: everyone who lives in AEON, what they remember and what they have been doing.
import { eraPage } from './eras.mjs';
import { miniBars, segmentBar } from '../charts.mjs';
import { avatar, button, emptyState, meter, pageFrame, residentColor, tile, tiles } from '../components.mjs';
import { isResearch } from '../space.mjs';
import { firstDay, nameDays, taskTrack } from '../time-series.mjs';
import { formatNumber, h, timeAgo } from '../ui.mjs';
import { explorationActions } from './exploration.mjs';
import { lifeMark, lifeTitle } from './life-controls.mjs';
import { researchAdd, residentOrigin } from './research-residents.mjs';
import { addResident } from './resident-form.mjs';
import { lessonParts } from './resident-lessons.mjs';

const TEXT = {
  title: '居民', empty: '還沒有居民', text: '居民有自己的名字、個性和記憶，會一直留在紀元。', add: '加一位居民',
  people: (count) => `${count} 位`, demo: '示範', retired: '已退休', noWorld: '還沒加入世界', manyWorlds: (name, count) => `${name}等 ${count} 個世界`,
  memory: '記憶', memoryUnit: '條', memoryNote: '每位記得幾條', times: ' 條', tasks: '任務', taskUnit: '件完成', taskNote: '最近 14 天', lessons: '心得', lessonUnit: '條待審',
  columns: ['居民', '記憶', '完成的任務', '所在的世界', '心得'], cap: (count, limit) => `${count} / ${limit} 條`, count: (value) => `${value} 件`, review: (count) => `審核 ${count} 條`, none: '沒有待審',
};

async function load(ctx) {
  const [{ residents, lessons }, extra] = await Promise.all([
    ctx.api.get('/residents', { query: { since: firstDay() } }), ctx.api.get(isResearch ? '/space-people' : '/life'),
  ]);
  const lives = new Map(extra.residents?.map((row) => [row.resident_id, row]));
  const total = residents[0]?.days.map((_, day) => residents.reduce((sum, { days }) => sum + days[day], 0)) ?? [];
  return { lessons, days: nameDays(total), residents: residents.map((resident) => ({ ...resident, life: lives.get(resident.id),
    origin: isResearch ? residentOrigin(extra.kinds[resident.id]) : null, days: nameDays(resident.days) })) };
}

const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

function strip({ residents, days, lessons }) {
  const memories = residents.map(({ name, color, memory_count: value }) => ({ label: name, value, color: residentColor(color) }));
  return tiles(
    tile({ label: TEXT.memory, about: 'resident', value: sum(residents, 'memory_count'), unit: TEXT.memoryUnit, note: TEXT.memoryNote, chart: miniBars(memories, { label: TEXT.memoryNote, unit: TEXT.times, isAlone: true }) }),
    tile({ label: TEXT.tasks, about: 'task', value: sum(residents, 'tasks_done'), unit: TEXT.taskUnit, note: TEXT.taskNote, chart: taskTrack(days, { isAlone: true }), span: 1.4 }),
    tile({ label: TEXT.lessons, about: 'lesson', value: lessons.pending, unit: TEXT.lessonUnit, href: '#/lessons', chart: segmentBar(lessonParts(lessons), { label: TEXT.lessons }), span: 1.2 }),
  );
}

function memoryBar({ memory_count: count, memory_limit: limit }) {
  const text = TEXT.cap(formatNumber(count), formatNumber(limit));
  return h('div.memory-cell', null, meter(count, limit, { text }), h('span.small.soft', null, text));
}

function residentName({ id, name, persona, demo, life, origin }) {
  const topic = life?.goal?.text || life?.open_question || life?.last?.intent || persona;
  return h('div.resident-name', null,
    h('div.row', null, h('a.strong', { href: `#/residents/${id}`, title: name }, h('span.clip', null, name)), demo && h('span.tiny.quiet', null, TEXT.demo), life && lifeMark(life)),
    origin && h('p.tiny.quiet', null, origin),
    (topic || !isResearch) && h('p.small.soft.clip', { title: topic }, topic || '還沒有寫個性'),
    life?.last && h('p.tiny.quiet.clip', null, timeAgo(life.last.at), ' · ', lifeTitle(life.last)));
}

function residentRow(resident, busiest) {
  const { id, days, tasks_done: done, pending_lessons: pending } = resident;
  const { total, latest } = resident.worlds;
  const away = resident.status === 'retired';
  const inWorlds = total > latest.length ? TEXT.manyWorlds(latest[0], total) : latest.join('、');
  return h(`li.resident-row${away ? '.is-away' : ''}`, null,
    avatar(resident, { size: 'l', away }),
    residentName(resident),
    memoryBar(resident),
    h('div.task-cell', null, taskTrack(days, { height: 26, full: busiest }), h('span.small.soft', null, TEXT.count(formatNumber(done)))),
    h('span.small.soft.clip-2', { title: inWorlds }, inWorlds || TEXT.noWorld),
    pending ? button(TEXT.review(pending), { small: true, href: `#/residents/${id}?tab=lessons` }) : h('span.small.quiet', null, TEXT.none));
}

function draw(ctx, data) {
  const { residents } = data;
  const add = isResearch ? researchAdd(ctx, data.active) : button(TEXT.add, { icon: 'add', variant: 'primary', onclick: () => addResident(ctx) });
  const actions = isResearch ? [add, ...data.controls] : [...explorationActions(ctx, residents.some((r) => r.life)), ...data.controls, ...(residents.length ? [add] : [])];
  if (!residents.length) {
    return pageFrame({ title: TEXT.title, actions, body: emptyState({ page: true, title: TEXT.empty, text: TEXT.text, action: !isResearch && add }) });
  }
  const active = residents.filter(({ status }) => status === 'active');
  const retired = residents.filter(({ status }) => status === 'retired');
  const busiest = Math.max(1, ...residents.flatMap(({ days }) => days.map(({ value }) => value)));
  const list = (rows) => h('ul', null, rows.map((resident) => residentRow(resident, busiest)));
  return pageFrame({
    title: TEXT.title,
    actions,
    body: h('div.roster', null, strip(data), h('div.scroll', { 'data-scroll': 'roster' },
      h('div.resident-row.roster-head', { 'aria-hidden': true }, h('span'), TEXT.columns.map((label) => h('span', null, label))),
      list(active), retired.length > 0 && [h('h2.roster-retired', null, TEXT.retired), list(retired)])),
  });
}

export default {
  id: 'residents',
  route: '/residents',
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'resident' },
  styles: 'residents',
  render(ctx) {
    if (ctx.query.new) {
      ctx.setQuery({ new: null, import: null });
      addResident(ctx);
    }
    return eraPage(ctx, '/residents', () => load(ctx), (data) => draw(ctx, data));
  },
};
