// What the API's fixed values are called on screen, following docs/glossary.md. One place, so every page says the same.
const state = (label, mark, tone) => ({ label, mark, tone });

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

export const KEY_STATUS = {
  active: state('可以使用', 'done', 'done'),
  expired: state('已過期', 'stopped', 'waiting'),
  revoked: state('已收回', 'stopped', 'waiting'),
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
export const MEMORY_KIND = { lesson: '心得', skill: '做法', fact: '事實' };
export const WORLD_MODE = { auto: '自動進行', manual: '我來按' };
export const VIA = { ai: '連線的 AI', paste: '手動轉貼', script: '示範代打', admin: '管理員' };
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

export const KEY_SCOPE = { all: '全部都能做', world: '只限某個世界', resident: '只限某位居民', host: '只當主持人', assignment: '只做交辦任務' };
