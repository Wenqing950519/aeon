import { formatDate, h } from '../ui.mjs';

const TITLES = { beliefs: '信念', impressions: '品牌與工具印象', relations: '人際關係' };
const MEASURES = { beliefs: '認同', impressions: '好感', relations: '信任' };
const TEXT = {
  none: '還沒有紀錄。', anonymous: '未具名居民', past: '過去的變化', confidence: '把握',
  note: '根據已通過的心得整理。分數從 −5 到 +5，0 代表中立。',
};

function description(kind, { created_at: at, value: { text, score, confidence } }) {
  return h('div.version-what.stack', null, h('p.lesson-text', null, text),
    h('p.lesson-meta', null,
      h('span', null, MEASURES[kind], ' ', score > 0 ? '+' : '', score),
      h('span', null, TEXT.confidence, ' ', confidence, '%'),
      h('span', null, formatDate(at))));
}

function section(kind, { current, history, relation_names: names }) {
  const bySubject = Map.groupBy(history[kind], (row) => row.subject);
  const item = (entry) => {
    const previous = (bySubject.get(entry.subject) ?? []).filter(({ id }) => id !== entry.id);
    const title = kind === 'relations' ? names?.[entry.subject] ?? TEXT.anonymous : entry.subject;
    return h('li.stack', null, h('strong.lesson-text', null, title), description(kind, entry),
      previous.length > 0 && h('details', null, h('summary.small', null, TEXT.past, ' · ', previous.length),
        h('ul.stack', null, previous.map((row) => h('li', null, description(kind, row))))));
  };
  return h('section.stack', null, h('h3.sub-head', null, TITLES[kind]),
    current[kind].length ? h('ul.stack', null, current[kind].map(item)) : h('p.small.quiet', null, TEXT.none));
}

export function ledgerTab(ledger) {
  return h('div.scroll.stack', { 'data-scroll': 'ledger' }, h('p.small.soft', null, TEXT.note),
    Object.keys(TITLES).map((kind) => section(kind, ledger)));
}
