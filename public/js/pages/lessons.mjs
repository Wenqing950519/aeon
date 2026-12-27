// 心得: every lesson that waits for the admin, across all residents, and the ones already decided.
import { rankBars, segmentBar } from '../charts.mjs';
import { button, emptyState, loading, pageFrame, panel, residentColor, tabs } from '../components.mjs';
import { formatNumber, h } from '../ui.mjs';
import { togetherButton } from './lesson-batch.mjs';
import { listPager, turnTo } from './paging.mjs';
import { authorOf, decidedLesson, lessonCard, lessonParts } from './resident-lessons.mjs';

const TEXT = {
  title: '心得', back: '所有居民', see: '看所有居民',
  empty: '沒有等你審核的心得', text: '居民做完事會寫下一句學到的事，你同意之後才會寫進他的記憶。', none: '還沒有審過的心得。',
  waiting: '等你審核', decided: '審過的', sections: '心得的清單', count: (value) => `${value} 條待審`,
  after: '同意後會寫進他的記憶，之後每次做事都會帶著。寫錯了，隨時可以到他的記憶裡改寫或拿掉。',
  flagged: (value) => `其中 ${value} 條看起來可疑，排在最前面，請多看一眼。`,
  who: '誰寫的', most: (count) => `待審最多的 ${count} 位`, unit: ' 條', results: '到目前為止',
};

async function load({ api, query: { view, from } }) {
  const isDecided = view === 'decided';
  return { view: isDecided ? 'decided' : 'waiting', ...await api.get('/lessons', { query: { status: isDecided ? 'decided' : 'pending', from } }) };
}

function authorsPanel({ residents, by_status: { pending } }) {
  const bars = residents.map((resident) => ({ label: authorOf(resident), value: resident.pending, color: residentColor(resident.color) }));
  const isPart = residents.reduce((sum, resident) => sum + resident.pending, 0) < pending;
  return panel({ title: isPart ? TEXT.most(bars.length) : TEXT.who, scroll: true, body: h('div.lesson-side', null, rankBars(bars, { label: TEXT.who, unit: TEXT.unit })) });
}

const list = (...parts) => h('div.scroll', { 'data-scroll': 'lessons' }, parts);

const waitingList = (ctx, { lessons, summary: { flagged } }) => (lessons.length
  ? list(h('p.small.soft.lesson-lead', null, TEXT.after, flagged > 0 && TEXT.flagged(formatNumber(flagged))), h('ul', null, lessons.map((lesson) => lessonCard(ctx, lesson, { withAuthor: true }))))
  : emptyState({ title: TEXT.empty, text: TEXT.text }));

const decidedList = (ctx, { lessons }) => (lessons.length
  ? list(h('ul', null, lessons.map((lesson) => decidedLesson(ctx, lesson, { withAuthor: true }))))
  : emptyState({ text: TEXT.none }));

function draw(ctx, data) {
  const { view, lessons, summary, summary: { by_status: { pending, approved, rejected } } } = data;
  if (!pending && !approved && !rejected) return pageFrame({ title: TEXT.title, crumb: { label: TEXT.back, href: '#/residents' }, body: emptyState({ page: true, title: TEXT.empty, text: TEXT.text, action: button(TEXT.see, { href: '#/residents' }) }) });
  // A list that was just opened is still on its way.
  const whenRead = (id, show) => () => (view === id ? show(ctx, data) : loading());
  const pages = listPager(ctx, { name: 'from', label: TEXT[view], list: data, shown: lessons.length });
  return pageFrame({
    title: TEXT.title, crumb: { label: TEXT.back, href: '#/residents' }, aside: h('span.soft', null, TEXT.count(formatNumber(pending))),
    body: h('div.lesson-page', null,
      tabs({
        label: TEXT.sections, selected: view, onSelect: (next) => turnTo(ctx, { view: next === 'decided' ? next : null, from: null }),
        items: [
          { id: 'waiting', label: TEXT.waiting, count: formatNumber(pending), draw: whenRead('waiting', waitingList), tools: () => view === 'waiting' && [togetherButton(ctx, lessons), pages] },
          { id: 'decided', label: TEXT.decided, count: formatNumber(approved + rejected), draw: whenRead('decided', decidedList), tools: () => view === 'decided' && pages },
        ],
      }),
      h('aside.stack', null,
        pending > 0 && authorsPanel(summary),
        panel({ title: TEXT.results, body: h('div.lesson-side', null, segmentBar(lessonParts(summary.by_status), { label: TEXT.results })) }))),
  });
}

export default {
  id: 'lessons',
  parent: 'residents',
  route: '/lessons',
  title: TEXT.title,
  styles: 'residents',
  render: (ctx) => ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) }),
};
