import { facts } from '../components.mjs';
import { formatDate, h } from '../ui.mjs';
import { traceOf, usageOf } from './exploration-trace.mjs';

const states = {
  resting: '休息中', participated: '已參與', claimed: '已輪到，尚未提交', not_reached: '未輪到',
  disabled: '未啟用', budget_end: '步數用完',
};
const results = { confirmed: '已確認', pending: '待確認', failed: '失敗', unverified: '未驗證' };
const lessonStates = { pending: '等你審核', approved: '已寫入記憶', rejected: '不採用' };
const kinds = { read: '閱讀', reflect: '回想', rest: '休息', web: '指定頁閱讀', discover: '限時探索' };
const detail = (text) => h('p.small.soft', null, text);
const more = (count) => count > 0 && detail(`另有 ${count} 筆，請到居民頁查看完整經歷。`);

function lessonLine(id, lesson, ended) {
  const state = lessonStates[lesson.status];
  const memory = lesson.memory_text && lesson.memory_text !== lesson.text;
  return h('div.stack-tight', null,
    h('strong', null, '留下的心得'),
    lesson.text && h('p.prose', null, lesson.text),
    state && detail(`${ended ? '本場結束時' : '目前'} · ${state}`),
    memory && facts([['寫入的記憶', lesson.memory_text]]),
    h('a.link.small', { href: `#/residents/${id}?tab=lessons` }, '查看目前的心得審核狀態'));
}

function actionLine(id, item, names) {
  const { outcome, at, prepared_at: prepared, intent, kind, title, source, model, client, lesson, summary, step } = item;
  const origin = [client, model].filter(Boolean).join(' · ');
  return h('li.stack-tight', null,
    detail(`${formatDate(at ?? prepared)} · ${results[outcome]} · ${kinds[kind] ?? '選擇'}`),
    intent && h('strong', null, intent),
    item.reason && detail(item.reason),
    traceOf(item, names, kinds),
    summary && summary !== item.discovery?.summary && h('p', null, summary),
    (title || kind === 'web') && detail(`來源 · ${title || source}`),
    origin && detail(`AI 自行回報 · ${origin}`),
    lesson && detail(`心得 · ${lessonStates[lesson.status]}`),
    step && h('a.link.small', { href: `#/residents/${id}?step=${step}` }, item.discovery?.work_id ? `看第 ${step} 步的作品紀錄` : `看第 ${step} 步`));
}

function revisited(visit) {
  const activity = { search: '搜尋', open: '開啟正文', read: '閱讀', index: '查離線索引', library: '讀圖書館' };
  const earlier = visit.earlier_count || 0;
  return `${activity[visit.kind]}「${visit.query || visit.title || '街區資料'}」本場 ${visit.count - earlier} 次${earlier ? `，先前另有 ${earlier} 次紀錄` : ''}。`;
}

function outcomeLines(person) {
  const { outcomes, question, web_question: web, goal } = person;
  if (!outcomes) return null;
  const { readings, notes, lessons: { pending, approved, rejected } } = outcomes;
  const savedWords = notes || pending || approved || rejected || question || web || goal;
  const records = [
    readings > 0 && ['已確認閱讀', `${readings} 次`], notes > 0 && ['私人筆記', `${notes} 則`],
    pending > 0 && ['心得等你審核', `${pending} 條`], approved > 0 && ['已寫入記憶', `${approved} 條`],
    rejected > 0 && ['心得不採用', `${rejected} 條`],
  ].filter(Boolean);
  return [records.length > 0 && facts(records), !savedWords && detail('本場尚未留下私人筆記、心得或問題。')];
}

function writtenLine(id, item, ended) {
  const { lesson, note, step } = item;
  return h('li.explore-source.stack-tight', null,
    note && h('div.stack-tight', null,
      h('strong', null, '留下的私人筆記'), note.title && h('p', null, note.title), h('p.prose', null, note.text)),
    lesson && lessonLine(id, lesson, ended),
    step && h('a.link.small', { href: `#/residents/${id}?step=${step}` }, `查看第 ${step} 步的來源`));
}

function writtenHighlights({ id, actions, rechecks }, ended) {
  const written = [...actions, ...rechecks].filter(({ lesson, note }) => lesson || note).sort((a, b) => b.seq - a.seq);
  if (!written.length) return null;
  const featured = new Set([written.find(({ lesson }) => lesson), written.find(({ note }) => note)].filter(Boolean));
  const rest = written.filter((item) => !featured.has(item));
  const list = (items) => h('ul.stack', null, items.map((item) => writtenLine(id, item, ended)));
  return h('section.stack-tight', null, h('strong', null, '本場心得與私人筆記'), list(written.filter((item) => featured.has(item))),
    rest.length > 0 && h('details', null, h('summary', null, `另外 ${rest.length} 步留下的內容`), list(rest)));
}

function personLine(person, names, ended) {
  const { name, id, state, actions, rechecks, revisits, goal, question, web_question: web } = person;
  return h('details.explore-person', { 'data-focus': 'exploration-' + id },
    h('summary', null, name, ' · ', states[state] ?? '未輪到'),
    h('div.stack', null,
      state === 'resting' && person.wake_at && detail(`休息到 ${formatDate(person.wake_at)}`),
      h('div.stack-tight', null, h('strong', null, '本場指示'), h('p.prose', null, person.instruction || '自由探索')),
      writtenHighlights(person, ended),
      outcomeLines(person),
      facts([goal && ['目標', goal], question && ['未解問題', question], web && ['待查資料', web]]),
      revisits.map((visit) => [
        detail(`自主回訪 · ${revisited(visit)}`),
        visit.earlier && h('a.link.small', { href: `#/residents/${id}?step=${visit.earlier.step}` },
          `查看先前紀錄 · ${formatDate(visit.earlier.at)}`),
      ]),
      rechecks.map((check) => detail(`${formatDate(check.at)} 核對之前的行動 · ${results[check.outcome]}`)),
      actions.length > 0 && h('div.stack-tight', null, h('strong', null, '實際行動'),
        h('ol.stack', null, actions.map((act) => actionLine(id, act, names)))),
      more(person.omitted + person.rechecks_omitted),
      h('a.link.small', { href: `#/residents/${id}` }, '查看居民的經歷')));
}

function highlights(people) {
  const picks = people.flatMap((p) => p.revisits.map((r) => [p, r])).slice(0, 3);
  const questions = people.filter((p) => p.question || p.web_question || p.goal).slice(0, 3);
  return [
    picks.length > 0 && h('div.stack-tight', null, h('strong', null, '值得回看'),
      picks.map(([p, r]) => detail(`${p.name} 自行${revisited(r)}`))),
    questions.length > 0 && h('div.stack-tight', null, h('strong', null, '下次可接續'),
      questions.map((p) => detail(`${p.name} · ${p.question || p.web_question || p.goal}`))),
  ];
}

export function explorationReport(report, ended) {
  const { participated, pending, confirmed, unverified, failed, review, people } = report;
  const names = new Map(people.map((p) => [p.id, p.name]));
  return h('section.stack', null,
    h('h3', null, ended ? '探索報告' : '目前進展'),
    h('p', null, `${participated} 位有提交或核對行動，${people.filter((p) => p.state === 'not_reached').length} 位未輪到。`),
    facts([
      ['已確認', `${confirmed} 筆`], ['待確認', `${pending} 筆`], ['失敗', `${failed} 筆`], ['未驗證', `${unverified} 筆`],
      ['待審心得', `${review} 條`], ['模型用量', '無法取得'],
    ]),
    report.reading_hint && facts([['本場閱讀方向', report.reading_hint]]),
    highlights(people), report.usage && usageOf(report.usage), more(report.omitted),
    detail('僅管理員可看。展開居民查看選擇、來源與下次可接續的問題。'),
    h('div', null, people.toSorted((a, b) => b.actions.length - a.actions.length).map((p) => personLine(p, names, ended))));
}
