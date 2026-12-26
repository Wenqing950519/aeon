// 心得: every lesson that waits for the admin, across all residents, in one queue.
import { rankBars, segmentBar } from '../charts.mjs';
import { button, emptyState, pageFrame, panel, person, residentColor } from '../components.mjs';
import { h } from '../ui.mjs';
import { lessonCard, lessonParts, namesOf, sortQueue } from './resident-lessons.mjs';

const TEXT = {
  title: '心得', back: '所有居民', empty: '沒有等你審核的心得', text: '居民做完事會寫下一句學習，你同意後才進記憶。', see: '看所有居民',
  queue: '等你審核', count: (value) => `${value} 條待審`, flagged: (value) => `其中 ${value} 條看起來可疑，排在最前面`,
  who: '誰寫的', unit: ' 條', results: '到目前為止',
};

async function load(ctx) {
  const [{ counts }, { residents }, { keys }, { lessons }] = await Promise.all([ctx.readOverview(), ctx.api.get('/residents'), ctx.api.get('/keys'), ctx.api.get('/lessons', { query: { status: 'pending' } })]);
  return {
    residents: residents.filter(({ pending_lessons: pending }) => pending > 0).map(({ id, name, color, status, pending_lessons: pending }) => ({ id, name, color, status, pending })),
    lessons: sortQueue(lessons),
    keyNames: namesOf(keys, 'label'),
    counts: { ...counts.lessons, pending: lessons.length },
  };
}

const frame = (body, aside) => pageFrame({ title: TEXT.title, aside, crumb: { label: TEXT.back, href: '#/residents' }, body });

function draw(ctx, { residents, lessons, keyNames, counts }) {
  if (!lessons.length) return frame(emptyState({ page: true, title: TEXT.empty, text: TEXT.text, action: button(TEXT.see, { href: '#/residents' }) }));
  const authors = new Map(residents.map((resident) => [resident.id, resident]));
  const flagged = lessons.filter(({ flags }) => flags.length).length;
  const cards = lessons.map((lesson) => {
    const resident = authors.get(lesson.resident_id);
    return lessonCard(ctx, lesson, { keyNames, resident: resident ?? { id: lesson.resident_id, name: lesson.resident_name }, isRetired: resident?.status === 'retired' });
  });
  const bars = residents.toSorted((left, right) => right.pending - left.pending).map((resident) => ({ label: person(resident), value: resident.pending, color: residentColor(resident.color) }));
  return frame(h('div.lesson-page', null,
    panel({ title: TEXT.queue, tools: flagged > 0 ? [h('span.small.soft', null, TEXT.flagged(flagged))] : [], scroll: true, body: h('ul', null, cards) }),
    h('aside.stack', null,
      panel({ title: TEXT.who, body: h('div.lesson-side', null, rankBars(bars, { label: TEXT.who, unit: TEXT.unit })) }),
      panel({ title: TEXT.results, body: h('div.lesson-side', null, segmentBar(lessonParts(counts), { label: TEXT.results })) }))),
  h('span.soft', null, TEXT.count(lessons.length)));
}

export default {
  id: 'lessons',
  parent: 'residents',
  route: '/lessons',
  title: TEXT.title,
  styles: 'residents',
  render: (ctx) => ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) }),
};
