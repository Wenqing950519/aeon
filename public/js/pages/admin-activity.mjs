// What the 活動紀錄 page makes of an entry: its sentence, who did it, and the facts shown when it is opened.
import { describeAction, describeActivity, describeActor, withNames } from '../activity.mjs';
import { formatDate, h, UNKNOWN } from '../ui.mjs';
import { SETTING, VIA } from '../words.mjs';

// The parts AEON sorts every entry into.
export const GROUPS = { decisions: '居民的決定', worlds: '世界進度', learning: '心得與記憶', tasks: '任務', alerts: '警示', aeon: '居民、連線與設定' };

const TEXT = {
  someone: '居民',
  facts: {
    at: '時間', who: '誰做的', steppedIn: '管理員介入', yes: '是', world: '世界', round: '回合', resident: '居民', via: '怎麼交的', client: 'AI 工具', model: '模型',
    choice: '做了什麼', reason: '原因', refusal: 'AI 收到的說明', note: '備註', ruling: '公開的結果', summary: '摘要', skipped: '被略過的居民', changed: '改了什麼', limit: '回合上限', exported: '備份匯出時間', copied: '備份的時間', closed: '一起失效的連線',
  },
  roundNumber: (round) => `第 ${round} 回合`,
  rounds: (count) => `${count} 回合`,
  keys: (count) => `${count} 條，它們的世界或居民已經不在了`,
  residentFields: {
    name: '名字', persona: '個性', core: '個性的核心', color: '代表色', auto_approve: '心得自動通過',
  },
  on: '開', off: '關',
  change: (name, before, after) => `${name}：${before} 改成 ${after}`,
  threshold: (value) => `門檻 ${value}`,
};

// The resident an entry is about, whether it names them or only the place they have in a world.
export function personIn({ data, people, resident_name: name }) {
  const place = people[data.seat];
  const id = data.resident_id ?? place?.resident_id;
  return id ? { id, name: name ?? place?.name ?? data.name ?? TEXT.someone } : null;
}

export const readEntry = (event) => ({ id: `${event.world_id}-${event.seq}`, event, by: describeActor(event), ...describeActivity(event, event.people) });

// ---- Facts for the drawer ----

const link = (href, text) => h('a.link', { href }, text);
const readable = (value) => (typeof value === 'boolean' ? (value ? TEXT.on : TEXT.off) : value);
const lines = (items) => items.length > 0 && items.map((item) => h('p', null, item));

function changesOf({ kind, data }, ruleNames) {
  if (kind === 'settings_changed') {
    return Object.keys(data.after).filter((field) => data.after[field] !== data.before[field]).map((field) => TEXT.change(SETTING[field] ?? field, readable(data.before[field]), readable(data.after[field])));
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

const known = (pairs) => pairs.filter(([, value]) => value);

// When, who, where and about whom.
function originOf({ event, by }) {
  const words = TEXT.facts;
  const person = personIn(event);
  return known([
    [words.at, formatDate(event.at)],
    [words.who, by],
    [words.world, event.world_name !== null && link(`#/worlds/${event.world_id}`, event.world_name)],
    [words.resident, person && link(`#/residents/${person.id}`, person.name)],
  ]);
}

// Everything else there is to know about it.
export function detailsOf({ event }, ruleNames) {
  const { data, kind, round, people } = event;
  const words = TEXT.facts;
  const skipped = (Array.isArray(data.forced) ? data.forced : []).map((seat) => people[seat]?.name ?? TEXT.someone);
  const changed = lines(changesOf(event, ruleNames));
  return known([
    [words.steppedIn, event.stepped_in && words.yes],
    [words.round, event.world_name !== null && round > 0 && TEXT.roundNumber(round)],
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
    [words.copied, data.made_at && formatDate(data.made_at)],
    [words.closed, data.keys_closed > 0 && TEXT.keys(data.keys_closed)],
  ]);
}

export const factsOf = (entry, ruleNames) => [...originOf(entry), ...detailsOf(entry, ruleNames)];
