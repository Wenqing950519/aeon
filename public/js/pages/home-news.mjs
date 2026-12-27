// What happened since somebody last looked: the residents and what they chose on one side, everything else on the other.
import { describeActivity } from '../activity.mjs';
import { avatar, button, emptyState, entity, mark, notice, panel, rows } from '../components.mjs';
import { icon } from '../icons.mjs';
import { isNew } from '../last-visit.mjs';
import { menuButton, runAction } from '../overlay.mjs';
import { formatMoment, formatNumber, h, timeAgo } from '../ui.mjs';
import { LIFE_STATUS } from '../words.mjs';
import { boardButton } from './life-board.mjs';
import { placeOf, together } from './home-lines.mjs';
import { batchLife, editParallelism, lifeLink, lifeMark, lifeTitle } from './life-controls.mjs';

const TEXT = {
  residents: '居民近況', allResidents: (count) => `看全部 ${count} 位`, people: (label, count) => `${label} ${count} 位`,
  demo: '示範', fresh: '新', shared: ' · 已分享', unclear: '這一步沒有得到結果',
  settings: '活動設定', each: '每位居民的活動設定', together: '同時最多幾位',
  connect: '不想每次自己貼？讓 AI 連進來一次，之後叫它一聲，它就自己替居民做決定。', connectAction: '讓 AI 連進來',
  recent: '最近發生的事', all: '看全部', seen: '上次看到這裡', alike: (text, count) => `${text}，另有 ${count} 筆類似的`, nothing: '還沒有別的事發生。',
};

const ORDER = ['busy', 'ready', 'unconfirmed', 'budget_end', 'paused', 'resting', 'closed'];
const LINES = 10;

function residentRow(row) {
  const { name, demo, last, goal, open_question: question } = row;
  const label = last ? lifeTitle(last) : goal?.text || question;
  const result = last && (last.outcome === 'ok' ? last.observed || last.reason : TEXT.unclear);
  return h('li', null, h('a.life-entry', { href: lifeLink(row), 'data-focus': row.resident_id },
    avatar(row, { size: 'l' }),
    h('div.life-story', null,
      h('div.row', null, h('strong.clip', null, name), demo && h('span.tiny.quiet', null, TEXT.demo), lifeMark(row),
        last && h('span.life-when', null, isNew(last.at) && h('span.home-new', null, TEXT.fresh), timeAgo(last.at))),
      label && h('p.clip', { title: label }, label, last?.published && TEXT.shared),
      result && h('p.small.soft.clip', { title: result }, result)),
    icon('forward')));
}

function settingsButton(ctx, { residents: { total, by_status: states }, parallelism }) {
  const everybody = async () => batchLife(ctx, (await ctx.api.get('/life', { signal: ctx.signal })).residents);
  return menuButton(TEXT.settings, [
    { label: TEXT.each, icon: 'edit', run: (node) => runAction(node, everybody) },
    { label: TEXT.together, icon: 'resident', run: () => editParallelism(ctx, parallelism, total, states.busy ?? 0) },
  ], { small: true, icon: 'settings' });
}

export function residentsPanel(ctx, data) {
  const { residents: { total, by_status: states, latest, board }, begun, connected } = data;
  return panel({
    title: TEXT.residents,
    tools: [boardButton(ctx, board), settingsButton(ctx, data), h('a.link.small', { href: '#/residents' }, TEXT.allResidents(formatNumber(total)))],
    body: [
      h('p.home-standing.small', null, ORDER.filter((state) => states[state]).map((state) => mark({ ...LIFE_STATUS[state], label: TEXT.people(LIFE_STATUS[state].label, formatNumber(states[state])) }))),
      begun && !connected && notice({ text: TEXT.connect, action: button(TEXT.connectAction, { small: true, href: '#/connect?new=1' }) }),
      h('ul', null, latest.map(residentRow)),
    ],
  });
}

function newsRow([event, ...alike]) {
  const { about, text: first } = describeActivity(event, event.people);
  const text = alike.length ? TEXT.alike(first, formatNumber(alike.length)) : first;
  const href = placeOf(event);
  const inner = [
    event.resident_name && about === 'resident' ? avatar({ name: event.resident_name, color: event.resident_color }) : entity(about),
    h('span.grow', null, h('span.clip-2', { title: text }, text), event.world_name && h('span.tiny.quiet.clip', null, event.world_name)),
    h('span.num.tiny.quiet', null, formatMoment(event.at)),
  ];
  return h('li', null, h(href ? 'a.news-row' : 'div.news-row', { href, 'data-focus': href ? `news-${event.world_id}-${event.seq}` : null }, inner));
}

export function newsPanel({ recent }) {
  const shown = together(recent, isNew).slice(0, LINES);
  const firstSeen = shown.findIndex(([{ at }]) => !isNew(at));
  const lines = shown.map(newsRow);
  if (firstSeen > 0) lines.splice(firstSeen, 0, h('li.home-seen.tiny', null, TEXT.seen));
  return panel({
    title: TEXT.recent, tools: [h('a.link.small', { href: '#/activity' }, TEXT.all)],
    body: lines.length ? rows(lines, { tight: true }) : emptyState({ text: TEXT.nothing }),
  });
}
