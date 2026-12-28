// One connection in a drawer: everything known about it, what it did lately, a new code for it, and taking it back.
import { isOwnComputer } from '../address.mjs';
import { button, errorState, facts, loading, mark, notice, panel, rows } from '../components.mjs';
import { lifeBrief, taskBrief } from '../life-brief.mjs';
import { confirmAction, openDrawer, runAction } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { fill, formatDate, h, timeAgo } from '../ui.mjs';
import { CONNECTION_STATE, KEY_SCOPE } from '../words.mjs';
import { showWayIn } from './connect-recipes.mjs';
import { archived } from './connect-words.mjs';
import { lifeLink, lifeTitle, platform } from './life-controls.mjs';
import { callBack } from './who-comes.mjs';

const TEXT = {
  status: '狀態', scope: '可以做什麼', people: '陪哪幾位', steps: '選了幾次', client: '用在哪裡', seen: '最近連上', tool: '自報的工具', model: '自報的模型',
  created: '建立時間', expires: '到期', revoked: '收回時間', until: '代碼有效到', ending: '鑰匙最後四碼', never: '還沒連上過',
  used: (used, limit) => `${used} 次${limit ? `，最多 ${limit} 次` : '，不限次數'}`,
  recent: '最近做完的任務', nothing: '還沒做完任何任務。', log: '看它做過的每件事',
  chosen: '最近替居民選的事', noneChosen: '還沒替居民選過。', unsure: ' · 沒有得到結果',
  callBack: '請它回來', another: '再建立一條',
  why: {
    waiting: () => '還沒有 AI 用它接上。代碼只會顯示一次，沒有留下來的話，重新拿一組就好。',
    late: () => '代碼三天內沒有用就會過期。重新拿一組，再貼給你的 AI。',
    spent: ({ step_limit: limit }) => `已經替居民選滿 ${limit} 次。要再請 AI 陪他們，就再建立一條。`,
    expired: () => '這條連線到期了，用它的 AI 已經連不上。還要用的話，就再建立一條。',
    revoked: () => '這條連線收回了，用它的 AI 已經連不上。還要用的話，就再建立一條。',
  },
  revoke: '收回',
  revokeTitle: (label) => `要收回「${label}」嗎？`,
  revokeText: '用這條連線的 AI 會立刻連不上，它手上的任務會讓給別人。收回之後不能復原，要再接上得重新建立一條。',
  revokeLife: '用這條連線的 AI 會立刻連不上，不會再替居民選。居民的步數和設定不會變，其他連線還可以接著陪他們。收回之後不能復原，要再接上得重新建立一條。',
  revokedDone: '連線收回了。',
  renew: '重新拿代碼',
  renewTitle: (label) => `要替「${label}」重新拿代碼嗎？`,
  renewText: ['會給你一組新的代碼。換一台電腦、換一個 AI，或原來的地方斷線了，都用這個重新接上。', '現在用這條連線的 AI 會立刻斷線。它做過的事都留著，可以做什麼也不變。'],
};

const RECENT = 5;

export const describeScope = ({ type, world_name: world, resident_name: resident, resident_ids: group }) => {
  if (group) return `${KEY_SCOPE[type]} · ${group.length} 位`;
  const name = resident ?? world;
  return name ? `${KEY_SCOPE[type]} · ${name}` : KEY_SCOPE[type];
};

const stepsLeft = ({ step_limit: limit, steps_used: used }) => (limit ? limit - used : null);

// What to say to the AI that used this connection before. It has the key already.
function wordsFor(key) {
  const { type, resident_id: resident, resident_ids: residents } = key.scope;
  const place = { origin: location.origin, local: isOwnComputer(location.hostname) };
  if (!type.startsWith('life')) return taskBrief({ ...place, type, resident });
  return lifeBrief({ ...place, resident, residents, web: type === 'life_web', steps: stepsLeft(key), request: crypto.randomUUID() });
}

export const lastSeen = (at) => (at ? timeAgo(at) : h('span.quiet', null, TEXT.never));

const findRecent = async ({ api }, key) => (await api.get('/tasks', { query: { key: key.id, status: 'done', limit: RECENT } })).tasks;

const recentTasks = (tasks) => (tasks.length
  ? rows(tasks.map(({ title, world_name: world, updated_at: at }) => h('li', null, h('span.grow.clip', null, title), world && h('span.small.soft', null, world), h('span.small.quiet', null, timeAgo(at)))), { tight: true })
  : h('p.soft', null, TEXT.nothing));

const ended = (key) => ['expired', 'revoked'].includes(key.status);
export const connectionState = (key) => mark(archived(key) && !ended(key)
  ? { ...CONNECTION_STATE.expired, label: '僅供查閱' } : CONNECTION_STATE[key.status]);

const recentChoices = (steps) => (steps.length
  ? rows(steps.map((step) => h('li', null, h(isResearch ? 'span.grow.clip' : 'a.link.grow.clip', { href: isResearch ? null : lifeLink(step) }, lifeTitle(step), step.outcome !== 'ok' && TEXT.unsure), h('span.small.soft', null, platform(step)), timeAgo(step.at))))
  : h('p.soft', null, TEXT.noneChosen));

async function revoke(ctx, key, node, close) {
  const text = archived(key) ? '收回後，這條連線就不能再用了。過去的紀錄會保留。' : key.scope.type.startsWith('life') ? TEXT.revokeLife : TEXT.revokeText;
  const agreed = await confirmAction({ title: TEXT.revokeTitle(key.label), text, action: TEXT.revoke, danger: true });
  if (agreed && await ctx.act(node, () => ctx.api.post(`/keys/${key.id}/revoke`), { done: TEXT.revokedDone })) close();
}

// The server says whether somebody would be cut off: an AI may have come in since this drawer was opened.
export async function newCode(api, key, confirm) {
  try {
    return await api.post(`/keys/${key.id}/renew`);
  } catch (error) {
    if (error.code !== 'key_in_use') throw error;
    return await confirm() ? api.post(`/keys/${key.id}/renew`, { cut_off: true }) : null;
  }
}

async function renew(ctx, key, node, close) {
  const confirm = () => confirmAction({ title: TEXT.renewTitle(key.label), text: TEXT.renewText, action: TEXT.renew });
  const made = await runAction(node, () => newCode(ctx.api, key, confirm));
  if (!made) return;
  close();
  showWayIn(ctx, made);
}

// The form for a new one, opened on the same kind.
function another({ scope: { type, world_id: world, resident_id: resident } }) {
  const hints = { life: { life: 1, resident }, life_web: { life: 1, resident }, world: { world } }[type] ?? {};
  const query = new URLSearchParams(Object.entries({ new: 1, ...hints }).filter(([, value]) => value));
  return button(TEXT.another, { icon: 'connect', variant: 'primary', href: `#/connect?${query}` });
}

// A connection has one next step: its code, the way back, or another one like it. The server says which state it is in.
function nextStep(ctx, key, close) {
  const again = (variant) => button(TEXT.renew, { icon: 'key', variant, onclick: (node) => renew(ctx, key, node, close) });
  const take = button(TEXT.revoke, { variant: 'danger', onclick: (node) => revoke(ctx, key, node, close) });
  if (archived(key)) return ended(key) ? null : take;
  return {
    active: () => [take, again(), button(TEXT.callBack, { variant: 'primary', onclick: () => callBack(key.label, wordsFor(key)) })],
    waiting: () => [take, again('primary')],
    late: () => [take, again('primary')],
    spent: () => [take, another(key)],
  }[key.status]?.() ?? another(key);
}

export async function openConnection(ctx, key) {
  const recent = h('div', null, loading());
  const daily = key.life_recent;
  openDrawer({
    title: key.label,
    body: h('div.stack', null,
      archived(key) ? notice({ text: '研究紀元不能用這條連線替居民安排日常活動。這裡保留過去的紀錄。' }) : TEXT.why[key.status] && notice({ text: TEXT.why[key.status](key) }),
      facts([
        [TEXT.status, connectionState(key)],
        [TEXT.scope, describeScope(key.scope)],
        key.scope.resident_names && [TEXT.people, key.scope.resident_names.join('、')],
        daily && [TEXT.steps, TEXT.used(key.steps_used, key.step_limit)],
        key.client_hint && [TEXT.client, key.client_hint],
        [TEXT.seen, lastSeen(key.last_seen)],
        !archived(key) && key.code_until && [TEXT.until, formatDate(key.code_until)],
        key.last_client && [TEXT.tool, key.last_client],
        key.last_model && [TEXT.model, key.last_model],
        [TEXT.created, formatDate(key.created_at)],
        key.revoked_at ? [TEXT.revoked, formatDate(key.revoked_at)] : [TEXT.expires, formatDate(key.expires_at)],
        [TEXT.ending, h('span.num', null, key.hint)],
      ]),
      panel({ title: daily ? TEXT.chosen : TEXT.recent, tools: key.last_seen ? [h('a.link.small', { href: `#/activity?key=${key.id}` }, TEXT.log)] : [], body: recent })),
    foot: ({ close }) => nextStep(ctx, key, close),
  });
  if (daily) return fill(recent, recentChoices(daily));
  try {
    fill(recent, recentTasks(await findRecent(ctx, key)));
  } catch (error) {
    fill(recent, errorState(error));
  }
}
