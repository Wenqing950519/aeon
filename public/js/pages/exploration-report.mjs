import { facts } from '../components.mjs';
import { formatDate, h } from '../ui.mjs';
import { LESSON_STATUS } from '../words.mjs';
import { traceOf, usageOf } from './exploration-trace.mjs';

const states = {
  resting: '休息中', participated: '已參與', claimed: '已輪到，尚未提交', not_reached: '未輪到',
  disabled: '未啟用', budget_end: '步數用完',
};
const results = { confirmed: '已確認', pending: '待核對', failed: '失敗', unverified: '未驗證' };
const kinds = { read: '閱讀', reflect: '回想', rest: '休息', web: '指定頁閱讀', discover: '限時探索' };
const detail = (text) => h('p.small.soft', null, text);
const more = (count) => count > 0 && detail(`另有 ${count} 筆，請到居民頁查看完整經歷。`);

function actionLine(id, item, names) {
  const { outcome, at, prepared_at: prepared, intent, kind, title, source, model, client, lesson, summary, step } = item;
  const origin = [client, model].filter(Boolean).join(' · ');
  return h('li.stack-tight', null,
    detail(`${formatDate(at ?? prepared)} · ${results[outcome]} · ${kinds[kind] ?? '選擇'}`),
    intent && h('strong', null, intent),
    item.reason && detail(item.reason),
    item.offered && detail(`當時可選 · ${item.offered.kinds.map((action) => kinds[action]).join('、')}`),
    traceOf(item, names),
    summary && summary !== item.discovery?.summary && h('p', null, summary),
    (title || kind === 'web') && detail(`來源 · ${title || source}`),
    origin && detail(`AI 自行回報 · ${origin}`),
    lesson && h('a.link.small', { href: `#/residents/${id}?tab=lessons` }, '心得 · ', LESSON_STATUS[lesson.status]?.label ?? '查看'),
    step && h('a.link.small', { href: `#/residents/${id}?step=${step}` }, item.discovery?.work_id ? `看第 ${step} 步的作品紀錄` : `看第 ${step} 步`));
}

function revisited(visit) {
  const activity = { search: '搜尋', open: '開啟正文', read: '閱讀', index: '查離線索引', library: '讀圖書館' };
  const earlier = visit.earlier_count || 0;
  return `${activity[visit.kind]}「${visit.query || visit.title || '街區資料'}」本場 ${visit.count - earlier} 次${earlier ? `，先前另有 ${earlier} 次紀錄` : ''}。`;
}

function personLine(person, names) {
  const { name, id, state, actions, rechecks, revisits, goal, question, web_question: web } = person;
  return h('details.explore-person', { 'data-focus': id },
    h('summary', null, name, ' · ', states[state] ?? '未輪到'),
    h('div.stack', null,
      state === 'resting' && person.wake_at && detail(`休息到 ${formatDate(person.wake_at)}`),
      facts([goal && ['計畫', goal], question && ['未解問題', question], web && ['待查資料', web]]),
      revisits.map((visit) => [
        detail(`自主回訪 · ${revisited(visit)}`),
        visit.earlier && h('a.link.small', { href: `#/residents/${id}?step=${visit.earlier.step}` },
          `查看先前紀錄 · ${formatDate(visit.earlier.at)}`),
      ]),
      rechecks.map((check) => detail(`${formatDate(check.at)} 核對之前的行動 · ${results[check.outcome]}`)),
      h('ol.stack', null, actions.map((act) => actionLine(id, act, names))),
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
      ['已確認', `${confirmed} 筆`], ['待核對', `${pending} 筆`], ['失敗', `${failed} 筆`], ['未驗證', `${unverified} 筆`],
      ['待審心得', `${review} 條`], ['模型用量', '無法取得'],
    ]),
    highlights(people), report.usage && usageOf(report.usage), more(report.omitted),
    detail('僅管理員可看。展開居民查看選擇、來源與下次可接續的問題。'),
    h('div', null, people.toSorted((a, b) => b.actions.length - a.actions.length).map((p) => personLine(p, names))));
}
