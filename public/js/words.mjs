// What the API's fixed values are called on screen, following docs/glossary.md. One place, so every page says the same.
const state = (label, mark, tone) => ({ label, mark, tone });

export const LIFE_STATUS = {
  closed: state('還沒開始活動', 'stopped', 'waiting'),
  ready: state('等 AI 來', 'waiting', 'resident'),
  busy: state('AI 進行中', 'running', 'running'),
  resting: state('休息中', 'paused', 'waiting'),
  paused: state('暫停中', 'paused', 'amber'),
  unconfirmed: state('上一步待確認', 'attention', 'amber'),
  budget_end: state('步數用完', 'stopped', 'amber'),
};

export const CONDITION = { full: '完整經歷', no_preferences: '拿掉偏好', baseline: '只留取樣時的身分' };

export const WORLD_STATUS = {
  draft: state('還沒開始', 'waiting', 'waiting'),
  running: state('進行中', 'running', 'running'),
  paused: state('暫停中', 'paused', 'amber'),
  limit_reached: state('回合數用完', 'stopped', 'waiting'),
  finished: state('已結束', 'done', 'done'),
};

export const ROUND_STATUS = {
  collecting: state('等大家決定', 'running', 'running'),
  ready: state('都交了，等你結算', 'attention', 'amber'),
  hosting: state('等主持人決定', 'attention', 'amber'),
  idle: state('等你開下一回合', 'attention', 'amber'),
};

// A resident within the current round
export const PERSON_STATUS = {
  waiting: state('等 AI 來領', 'waiting', 'waiting'),
  working: state('處理中', 'running', 'running'),
  submitted: state('已交', 'done', 'done'),
  skipped: state('被略過', 'stopped', 'waiting'),
  resting: state('這回合休息', 'stopped', 'waiting'),
  cancelled: state('已取消', 'stopped', 'waiting'),
};

export const TASK_STATUS = {
  open: state('等 AI 來領', 'waiting', 'waiting'),
  claimed: state('處理中', 'running', 'running'),
  done: state('完成', 'done', 'done'),
  skipped: state('被略過', 'stopped', 'waiting'),
  cancelled: state('已取消', 'stopped', 'waiting'),
};

// late: nobody used the code in time, so it takes a new one. spent: it made all the choices it was allowed.
export const CONNECTION_STATE = {
  active: state('接上了', 'done', 'done'),
  waiting: state('還沒接上', 'waiting', 'waiting'),
  late: state('代碼過期了', 'attention', 'amber'),
  spent: state('次數用完了', 'stopped', 'waiting'),
  expired: state('已過期', 'stopped', 'waiting'),
  revoked: state('已收回', 'stopped', 'waiting'),
};

// Whether an AI will come for what waits, by the words of the API. full: as many as may at the same time are at work.
// nobody: there is none.
export const HELPER_STATE = {
  here: state('正在做別的', 'running', 'running'),
  regular: state('會自己來', 'running', 'running'),
  full: state('要等一位做完', 'waiting', 'waiting'),
  recent: state('剛剛連上過', 'waiting', 'waiting'),
  away: state('離開了', 'paused', 'amber'),
  new: state('還沒接上', 'waiting', 'waiting'),
  nobody: state('沒有人', 'attention', 'amber'),
};

export const LESSON_STATUS = {
  pending: state('等你審核', 'attention', 'amber'),
  approved: state('已同意', 'done', 'done'),
  rejected: state('不採用', 'stopped', 'waiting'),
};

export const SEVERITY = {
  info: state('提醒', 'notice', 'waiting'),
  warn: state('注意', 'attention', 'amber'),
  critical: state('嚴重', 'critical', 'red'),
};

export const TASK_KIND = { turn: '回合任務', host: '主持任務', assignment: '交辦任務' };
export const MEMORY_KIND = { lesson: '經驗', skill: '做法', fact: '事實' };
export const WORLD_MODE = { auto: '自動進行', manual: '我來按' };
// What a person decides for all of AEON. Errors about these fields use the same words: src/core/errors.mjs.
export const SETTING = {
  name: '名稱', name_en: '英文名稱', lease_minutes: 'AI 領了任務，最多等幾分鐘', key_days: '新的連線能用幾天', memory_limit: '每位居民最多記幾條',
  pause_on_critical: '先暫停發生問題的世界', auto_pause_minutes: '嚴重警示沒人處理，幾分鐘後全部暫停', default_guidelines: '新世界的守則',
};
export const VIA = { ai: '連線的 AI', paste: '用聊天 AI 貼一次', script: '示範代打', admin: '管理員' };
// A connection by its name. A backup comes back without the connections, so what they once did can name one that is gone.
// inWords(label): how the page puts a name that is known.
export const connectionName = (label, inWords = String) => (label ? inWords(label) : '以前的連線');
// Everyone who can cause an entry in the activity log.
export const ACTOR = { ...VIA, system: '紀元自動' };
export const ACTOR_COLOR = { ai: 'var(--cat-1)', paste: 'var(--cat-2)', script: 'var(--cat-3)', admin: 'var(--ink)', system: 'var(--waiting)' };
// What a message or a post in the harbour market can be about
export const TOPIC = { help: '求助', offer: '提供', ready: '準備好了', thanks: '道謝', meeting: '約見面' };

// Why the shop of a purchase task turned a step down
export const SHOP_REFUSAL = {
  not_found: '商店找不到這一項',
  unavailable: '庫存不夠',
  confirmation_required: '沒有確認，所以不成立',
  idempotency_conflict: '訂單代號重複了',
  already_committed: '這份報價已經買過了',
  quote_expired: '報價過期，要重新詢問',
  budget_exceeded: '超過預算，商店不賣',
  other: '商店沒有接受',
};

export const KEY_SCOPE = {
  all: '什麼任務都可以', life: '陪居民過日子', world: '只參加一個世界', assignment: '只做你交辦的事', resident: '只扮演一位居民', host: '當主持人',
  life_web: '陪居民過日子，可讀網頁',
};
