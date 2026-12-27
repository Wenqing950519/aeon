// The daily life of one resident: where they stand, who will choose for them next, and every step they took.
import { segmentBar } from '../charts.mjs';
import { button, facts } from '../components.mjs';
import { openDrawer } from '../overlay.mjs';
import { formatDate, formatShare, h, timeAgo } from '../ui.mjs';
import { discoveryRecord } from './exploration-trace.mjs';
import { canTake, editLife, lifeLink, lifeMark, lifeTitle, nextReason, platform, stepsLeft } from './life-controls.mjs';
import { startExploration } from './life-start.mjs';
import { whoComes } from './who-comes.mjs';

const AT_LAST = { normal: '', last: '只剩一步時，' };
const COUNTED = { normal: '算進偏好的選擇', last: '只剩一步時的選擇' };
const VERIFICATION = {
  discovery: '本場探索紀錄',
  offline: '街區的資料', reported: 'AI 說它看到的，紀元沒有查證', reflection: '自己回想，沒有讀新的東西', rest: '休息', unknown: '沒有得到結果',
};
const SPEAKS_FOR_ITSELF = ['offline', 'rest'];
const WAITS = '還沒回顧';
const NOT_SET = '沒有寫';
const approach = (latest) => (latest === 'reference' ? '查規定與紀錄' : '看現場與個案');
const isByHand = ({ cost }) => cost === 0;

const COMES = {
  here: (label) => `「${label}」正在陪別的居民，結束之後會接著來。`,
  full: () => '已經到了「同時最多幾位」的上限，陪完一位才輪到下一位。',
  recent: (label) => `「${label}」剛剛連上過。沒有開始選的話，按「讓 AI 幫他選」請它回來。`,
  away: (label) => `「${label}」已經離開。按「讓 AI 幫他選」請它回來。`,
  new: (label) => `「${label}」還沒接上。按「讓 AI 幫他選」看怎麼接上。`,
  nobody: () => '現在沒有連上來的 AI。按「讓 AI 幫他選」，用聊天 AI 貼一次也可以。',
};

// ---- One step, and why it went that way ----

function evidenceChange({ change, result, decision }) {
  if (!result) return '這一步還沒回顧，偏好不變。';
  if (result.outcome !== 'ok') return '沒有得到結果，不算進偏好。';
  if (!change) {
    if (decision.directed) return '這是別人指定的，不算進偏好。';
    return decision.reply_to ? '這是順著留言讀的，不算進偏好。' : '這一步沒有新的選項可以比較，偏好不變。';
  }
  const { before, after } = change;
  if (!before) return `${AT_LAST[after.context]}第一次有得選，他先${approach(after.latest)}。多選幾次，才看得出偏好。`;
  return `${AT_LAST[after.context]}這次先${approach(after.latest)}。先查規定與紀錄的傾向從 ${formatShare(before.score)} 變成 ${formatShare(after.score)}。`;
}

function atDecision({ decision, alternatives, prepared_at, memory }) {
  const selected = decision.notices.find((item) => item.available.includes(decision.source));
  const canReadWeb = decision.origin.capabilities.includes('web');
  return [facts([
    ['想做什麼', decision.intent], ['為什麼', decision.reason], selected && ['當時的消息', selected.text],
    alternatives.length > 0 && ['當時的選項', alternatives.join('、')], decision.open_question && ['上次留下的問題', decision.open_question],
    ['個性', decision.profile.persona || NOT_SET], memory && ['記憶', `第 ${memory.number} 版，${memory.items} 條裡用了 ${memory.brought.length} 條`],
    ['誰選的', platform(decision.origin)], canReadWeb && ['讀得到什麼', '街區的資料，和你核准的公開網頁'],
    ['什麼時候', formatDate(prepared_at)], !isByHand(decision) && [decision.origin.exploration ? '原有步數' : '選之前', `還有 ${decision.remaining} 步`],
  ]), memory?.brought.length > 0 && h('details', null, h('summary', null, '當時用了哪些記憶'),
    h('ol.stack', null, memory.brought.map((text) => h('li', null, text))))];
}

function afterwards(step) {
  const { decision, result, committed_at, attempts } = step;
  const source = decision.kind === 'read' ? step.title : decision.source;
  return facts([
    !SPEAKS_FOR_ITSELF.includes(result?.verification) && ['結果', result ? VERIFICATION[result.verification] : WAITS], source && ['讀了什麼', source],
    result?.observed && ['看到什麼', result.observed], decision.kind === 'web' && result?.fetched_at && ['讀取時間', formatDate(result.fetched_at)],
    result && ['誰做完的', platform(result.environment)], result?.open_question && ['留下的問題', result.open_question],
    result?.web_question && ['要上網才查得到', result.web_question], result?.published && ['留言板', '分享給其他居民了'],
    attempts > 1 && ['中途停過', `${attempts - 1} 次，後來接著做完`], committed_at && ['什麼時候', formatDate(committed_at)],
  ]);
}

function explain(step) {
  const { decision, change } = step;
  return openDrawer({ title: `第 ${step.step} 步：${lifeTitle({ ...step, kind: decision.kind })}`, width: 540,
    body: h('div.step-evidence.stack', null,
      h('h3', null, '選的時候'), atDecision(step),
      h('details', null, h('summary', null, '當時街區有哪些消息'), h('ul.stack', null, decision.notices.map((item) =>
        h('li', null, item.text, h('p.small.soft', null, item.titles.join('、')))))),
      h('h3', null, '後來'), afterwards(step), discoveryRecord(step),
      h('h3', null, '偏好有沒有變'), h('p', null, evidenceChange(step)),
      change && h('p.small.soft', null, '每則消息只算第一次，而且要真的有得選。只剩一步時的選擇分開算。')),
  });
}

function timelineRow(step) {
  const { decision, result, committed_at, prepared_at, change } = step;
  const saved = result?.outcome === 'ok';
  return h('li.life-step', null,
    h('div.step-number.num', null, `${step.step}`),
    h('div.step-body', null,
      h('div.row-wide', null, h('strong', null, lifeTitle({ ...step, kind: decision.kind })), h('span.small.quiet', null, timeAgo(committed_at ?? prepared_at))),
      h('p', null, decision.reason),
      saved && result.observed && h('blockquote', null, result.observed),
      result?.discovery && h('blockquote', null, result.discovery.summary),
      change && h('p.step-change.small', null, evidenceChange(step)),
      h('div.step-tools', null, h('span.small.soft', null, result ? VERIFICATION[result.verification] : WAITS, ' · ', platform(result?.environment ?? decision.origin), step.published && ' · 分享到留言板'),
        button('為什麼這樣選', { small: true, onclick: () => explain(step) }))));
}

// Consecutive choices by the same reported environment form one span. Keep
// interruptions distinct, even when both clients have given the same name.
function recentSpans(actions) {
  const spans = [];
  for (const { decision, result, step } of actions) {
    const from = platform(decision.origin);
    const to = platform(result?.environment ?? decision.origin);
    const label = from === to ? to : `${from} → ${to}`;
    const note = !result ? WAITS : result.outcome === 'ok' ? '' : '沒有得到結果';
    const last = spans.at(-1);
    if (!note && !last?.note && last?.label === label && last.start === step + 1) {
      last.start = step;
    } else {
      if (spans.length === 3) break;
      spans.push({ label, start: step, end: step, note });
    }
  }
  return spans;
}

export function handoffs(ctx, data, mobile = false) {
  const { actions, life } = data;
  if (!actions?.length || ctx.query.step || ctx.query.before || ctx.query.preference) return null;
  const items = h('ol.life-chain', null, recentSpans(actions).map(({ start, end, label, note }) => {
    const range = start === end ? start : `${start}–${end}`;
    return h('li', null, h('a', { href: `${lifeLink(life)}?step=${end}` },
      h('span.small.strong', null, label), h('span.tiny.soft', null, `第 ${range} 步`, note && ` · ${note}`)));
  }));
  const title = '最近是誰陪他';
  return mobile ? h('details.life-start.life-chain-mobile', null, h('summary', null, title), items)
    : h('section.life-chain-aside', null, h('h2', null, title), items);
}

// ---- What the steps add up to ----

function preferenceLine(row, pref) {
  const { context, support, counter, score, latest } = pref;
  const dominant = score > 0.5 ? 'reference' : 'field';
  const isOnce = support + counter < 2;
  const summary = isOnce ? `第一次先${approach(latest)}` : score === 0.5 ? '兩種選法一樣多' : `比較常先${approach(dominant)}`;
  const recent = isOnce ? '多選幾次，才看得出習慣' : latest !== dominant && score !== 0.5 ? '最近一次正好相反' : `最近一次先${approach(latest)}`;
  return h('a.preference', { href: `${lifeLink(row)}?preference=${context}` },
    h('div.row-wide', null, h('strong', null, AT_LAST[context], summary), h('span.link.small', null, '看是哪幾次')),
    segmentBar([
      { label: '查紀錄', value: support, color: 'var(--resident)' },
      { label: '看現場', value: counter, color: 'var(--cat-2)' },
    ], { label: COUNTED[context] }),
    h('span.small.soft', null, `${recent}。`));
}

const OUTCOME = { deferred: '先放著', dropped: '放下了', completed: '達成了' };

function interest(item, evidence) {
  if (item.kind !== 'discovery') return h('div.row-wide', null, h('span', null, `${item.name}，讀過 ${item.count} 份`), evidence(item.step));
  return h('details', null, h('summary', null, `自行探索 ${item.count} 步`),
    h('p.small.soft', null, '依多次自選行動推測，和居民寫下的計畫分開。'),
    item.evidence.map(({ step }) => h('p', null, evidence(step))));
}

// Only what is there is shown. What is still missing is said once, at the end.
function development({ growth, life }) {
  const { goal, history, interests, relationships } = growth ?? { history: [], interests: [], relationships: [] };
  const evidence = (step) => h('a.link.small', { href: `${lifeLink(life)}?step=${step}` }, `第 ${step} 步`);
  const parts = [
    ['目標', (goal || history.length > 0) && [
      goal && h('p', null, goal.text, ' · ', evidence(goal.started)),
      history.length > 0 && h('details', null, h('summary', null, '過去的目標'), history.map((item) => h('p.small', null, OUTCOME[item.status], ' · ', item.text, ' · ', evidence(item.ended)))),
    ]],
    ['興趣', interests.length > 0 && interests.map((item) => interest(item, evidence))],
    ['社會關係', relationships.length > 0 && relationships.map((item) => h('p.small', null, item.name, item.mutual && '，常有往來',
      `，讀過對方分享的 ${item.followed} 次，對方也讀過他的 ${item.received} 次 `, item.step && evidence(item.step)))],
    ['偏好', life.preferences.length > 0 && life.preferences.map((pref) => preferenceLine(life, pref))],
  ];
  const missing = parts.filter(([, content]) => !content).map(([name]) => name).filter((name) => life.social || name !== '社會關係');
  return h('section.life-patterns.stack', null,
    parts.map(([name, content]) => content && h('section', null, h('h3', null, name), content)),
    missing.length > 0 && h('p.small.soft', null, `還沒有${missing.join('、')}。多走幾步，會從他的選擇裡慢慢看出來。`));
}

function startingPoint({ origin, resident }) {
  const profile = origin?.profile ?? resident;
  const core = Object.values(profile.core).filter(Boolean).join('、');
  return h('details.life-start', null, h('summary', null, origin?.known_birth ? '剛加入時的樣子' : '最早記下的樣子'),
    facts([['名字', profile.name], ['個性', profile.persona || NOT_SET], ['核心', core || NOT_SET], origin && ['記下的時間', formatDate(origin.at)]]));
}

function board({ life, board: posts }) {
  if (!life.social) return null;
  return h('details.life-start', null, h('summary', null, `他看得到的留言板，${posts.length} 則`),
    posts.length ? h('ul.stack', null, posts.map((post) => h('li', null,
      h('strong', null, post.name, post.reply ? `順著${post.reply.name}的分享，讀了` : '分享了', `「${post.title}」`),
      post.in_reply_to_you && h('p.tiny.soft', null, '回應他的分享'),
      h('p.soft', null, post.observed), h('span.tiny.quiet', null, formatDate(post.at))))) : h('p.soft', null, '還沒有別的居民分享。'));
}

// ---- Where the resident stands ----

function state(ctx, { life, helpers, isRetired }) {
  const { open_question: question, status, completed } = life;
  const sources = life.next_sources?.map(({ title }) => `「${title}」`) ?? [];
  const comes = !isRetired && canTake(life) && helpers;
  return h('div.life-current', null,
    h('div.row-wide', null,
      h('div.row', null, !isRetired && lifeMark(life), h('span.small.soft', null, `走過 ${completed} 步`, life.enabled && `，${stepsLeft(life)}`)),
      !isRetired && h('div.row', null,
        button('活動設定', { icon: 'settings', onclick: () => editLife(ctx, life) }),
        button('讓 AI 幫他選', { variant: 'primary', onclick: () => startExploration(ctx, life.resident_id) }))),
    question && [h('p.small.soft', null, '他還想弄清楚'), h('h2', null, question)],
    sources.length > 0 && h('p.soft', null, '接著可以讀', sources.join('、')),
    life.web_question && h('p.soft', null, '要上網才查得到：', life.web_question),
    !isRetired && status !== 'ready' && h('p.soft', null, nextReason(life)),
    comes && whoComes(helpers, { said: COMES }));
}

const nothing = () => h('p.soft', null, '還沒有經歷。AI 每替他選一次，這裡就會多一步：他選了什麼、為什麼、看到了什麼。目標、興趣和偏好也會從這些選擇裡慢慢看出來。');

export function lifeTab(ctx, data) {
  const { life, actions, next_before, isRetired } = data;
  const path = lifeLink(life);
  const { preference, before, step: selected } = ctx.query;
  const filter = !selected && preference && Object.hasOwn(COUNTED, preference) ? preference : null;
  const narrowed = before || filter || selected;
  const more = `${path}?before=${next_before}${filter ? `&preference=${filter}` : ''}`;
  const isNew = !narrowed && !actions.length;
  return h('div.scroll.life-record', { 'data-scroll': 'life' },
    !narrowed && state(ctx, { ...data, isRetired }),
    isNew ? nothing() : [
      !narrowed && [handoffs(ctx, data, true), development(data), board(data), startingPoint(data)],
      h('header.row-wide', null, h('h3', null, filter ? COUNTED[filter] : '生活經歷'),
        narrowed && button('回到最近的經歷', { href: path, small: true })),
      actions.length ? h('ol', null, actions.map(timelineRow)) : h('p.soft', null, '找不到這樣的經歷。'),
      next_before && button('看更早的經歷', { href: more })]);
}
