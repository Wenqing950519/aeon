// What the 活動紀錄 page adds to an entry: who did it, which group it belongs to, whether the admin stepped in, and the facts shown when it is opened.
import { actorOf, describeAction, describeActivity, describeActor, withNames } from '../activity.mjs';
import { formatDate, h, UNKNOWN } from '../ui.mjs';
import { VIA } from '../words.mjs';

export const TEXT = {
  groups: { decisions: '居民的決定', worlds: '世界進度', learning: '心得與記憶', tasks: '任務', alerts: '警示', aeon: '居民、鑰匙與設定' },
  steppedIn: '管理員介入',
  someone: '居民',
  facts: {
    at: '時間', who: '誰做的', steppedIn: '管理員介入', yes: '是', world: '世界', round: '回合', resident: '居民', via: '怎麼交的', client: 'AI 工具', model: '模型',
    choice: '做了什麼', reason: '原因', refusal: 'AI 收到的說明', note: '備註', ruling: '公開的結果', summary: '摘要', skipped: '被略過的居民', changed: '改了什麼', limit: '回合上限', exported: '備份匯出時間',
  },
  roundNumber: (round) => `第 ${round} 回合`,
  rounds: (count) => `${count} 回合`,
  fields: {
    name: '中文名稱', name_en: '英文名稱', lease_minutes: '任務保留分鐘數', key_days: '鑰匙天數', memory_limit: '記憶上限', auto_pause_minutes: '嚴重警示等待分鐘數', pause_on_critical: '嚴重警示時暫停世界', default_guidelines: '新世界的守則',
  },
  residentFields: {
    name: '名字', persona: '個性', core: '個性的核心', color: '代表色', auto_approve: '心得自動通過',
  },
  on: '開', off: '關',
  change: (name, before, after) => `${name}：${before} 改成 ${after}`,
  threshold: (value) => `門檻 ${value}`,
};

const GROUP_KINDS = {
  decisions: ['decision', 'step', 'action_refused'],
  worlds: ['world_created', 'world_started', 'world_finished', 'world_paused', 'world_resumed', 'round_opened', 'round_settled', 'limit_reached', 'market_cleared', 'host_needed', 'ruling', 'script_called'],
  learning: ['lesson_proposed', 'lesson_approved', 'lesson_rejected', 'memory_edit', 'memory_restore', 'memory_reset'],
  tasks: ['assignment_created', 'assignment_reported', 'assignment_cancelled', 'lease_expired'],
  alerts: ['alert_raised', 'alert_acked'],
};

const GROUP_OF = new Map(Object.entries(GROUP_KINDS).flatMap(([group, kinds]) => kinds.map((kind) => [kind, group])));

// Things the admin did that changed the course of a world, a resident or AEON, beyond running it normally.
const STEPS_IN = new Set([
  'decision', 'step', 'ruling', 'world_paused', 'world_resumed', 'world_finished', 'aeon_paused', 'aeon_resumed',
  'memory_edit', 'memory_restore', 'memory_reset', 'lesson_approved', 'lesson_rejected', 'resident_changed', 'resident_retired',
  'alert_acked', 'rules_changed', 'settings_changed', 'key_revoked', 'assignment_cancelled', 'demo_cleared', 'backup_imported',
]);

const nameOf = (event) => event.resident_name ?? event.data.name ?? TEXT.someone;

function isStepIn({ kind, data }, who) {
  if (who !== 'admin') return false;
  return STEPS_IN.has(kind) || (kind === 'round_settled' && data.forced?.length > 0);
}

// One log becomes entries the page can list, in the same order.
export const readLog = ({ events, people }) => events.map((event) => {
  const who = actorOf(event);
  const { about, text } = describeActivity(event, people);
  return { event, people, about, text, who, by: describeActor(event), group: GROUP_OF.get(event.kind) ?? 'aeon', steppedIn: isStepIn(event, who) };
});

// ---- Facts for the drawer ----

const link = (href, text) => h('a.link', { href }, text);
const readable = (value) => (typeof value === 'boolean' ? (value ? TEXT.on : TEXT.off) : value);
const lines = (items) => items.length > 0 && items.map((item) => h('p', null, item));

function changesOf({ kind, data }, ruleNames) {
  if (kind === 'settings_changed') {
    return Object.keys(data.after).filter((field) => data.after[field] !== data.before[field]).map((field) => TEXT.change(TEXT.fields[field] ?? field, readable(data.before[field]), readable(data.after[field])));
  }
  if (kind === 'rules_changed') {
    return Object.entries(data.changed).map(([id, { enabled, value }]) => `${ruleNames[id] ?? id}：${[enabled !== undefined && readable(enabled), value !== undefined && TEXT.threshold(value)].filter(Boolean).join('，')}`);
  }
  if (kind === 'resident_changed') return Object.keys(data.changed).map((field) => TEXT.residentFields[field] ?? field);
  return [];
}

// An AI on a key may not say what it is; a pasted answer names its AI only when the admin typed it.
function toolOf({ via, client, model }) {
  const words = TEXT.facts;
  if (via === 'ai') return [[words.client, client ?? UNKNOWN], [words.model, model ?? UNKNOWN]];
  return via === 'paste' ? [[words.client, client]] : [];
}

export function factsOf({ event, people, by, steppedIn }, ruleNames) {
  const { data, kind, round } = event;
  const words = TEXT.facts;
  const inWorld = event.world_name !== null;
  const skipped = (Array.isArray(data.forced) ? data.forced : []).map((seat) => people[seat]?.name ?? TEXT.someone);
  const changed = lines(changesOf(event, ruleNames));
  const known = [
    [words.at, formatDate(event.at)],
    [words.who, by],
    [words.steppedIn, steppedIn && words.yes],
    [words.world, inWorld && link(`#/worlds/${event.world_id}`, event.world_name)],
    [words.round, inWorld && round > 0 && TEXT.roundNumber(round)],
    [words.resident, data.resident_id && link(`#/residents/${data.resident_id}`, nameOf(event))],
    [words.choice, data.action && !data.forced && describeAction(data.action, people)],
    [words.via, data.via && !data.forced && VIA[data.via]],
    ...toolOf(data),
    [words.ruling, data.ruling && withNames(data.ruling.public, people)],
    kind === 'action_refused' ? [words.refusal, data.reason_zh] : [words.reason, kind !== 'world_finished' && data.reason],
    [words.note, data.note],
    [words.summary, data.summary],
    [words.skipped, skipped.join('、')],
    [words.limit, data.limits && TEXT.rounds(data.limits.max_rounds)],
    [words.changed, changed],
    [words.exported, data.exported_at && formatDate(data.exported_at)],
  ];
  return known.filter(([, value]) => value);
}
