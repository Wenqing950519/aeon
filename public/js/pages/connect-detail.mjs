// One connection in a drawer: everything known about its key, what it did lately, and taking the key back.
import { button, errorState, facts, loading, mark, panel, rows } from '../components.mjs';
import { confirmAction, openDrawer } from '../overlay.mjs';
import { fill, formatDate, h, timeAgo } from '../ui.mjs';
import { KEY_SCOPE, KEY_STATUS } from '../words.mjs';

const TEXT = {
  status: '狀態', scope: '可以做什麼', client: '給誰用', seen: '最近連上', tool: '自報的工具', model: '自報的模型',
  created: '發出時間', expires: '到期', revoked: '收回時間', ending: '鑰匙結尾', never: '從未連上', unnamed: '沒有填',
  recent: '最近做完的任務', nothing: '還沒做完任何任務。',
  revoke: '收回這把鑰匙',
  revokeTitle: (label) => `要收回「${label}」嗎？`,
  revokeText: '用這把鑰匙的 AI 會立刻連不上，它手上的任務會讓給別人。收回後不能復原，要再接上得發一把新的。',
  revoked_done: '鑰匙收回了。',
};

const RECENT = 5;

export const describeScope = ({ type, world_name: world, resident_name: resident }) => {
  const name = resident ?? world;
  if (!name) return KEY_SCOPE[type];
  return type === 'host' ? `${KEY_SCOPE.host}，限「${name}」` : `只限「${name}」`;
};

export const lastSeen = (at) => (at ? timeAgo(at) : h('span.quiet', null, TEXT.never));

async function findRecent({ api }, key) {
  const { tasks } = await api.get('/tasks', { query: { status: 'done' } });
  return tasks.filter(({ done_by: by }) => by?.key_id === key.id).slice(0, RECENT);
}

const recentTasks = (tasks) => (tasks.length
  ? rows(tasks.map(({ title, world_name: world, updated_at: at }) => h('li', null, h('span.grow.clip', null, title), world && h('span.small.soft', null, world), h('span.small.quiet', null, timeAgo(at)))), { tight: true })
  : h('p.soft', null, TEXT.nothing));

async function revoke(ctx, key, node, close) {
  const agreed = await confirmAction({ title: TEXT.revokeTitle(key.label), text: TEXT.revokeText, action: TEXT.revoke, danger: true });
  if (agreed && await ctx.act(node, () => ctx.api.post(`/keys/${key.id}/revoke`), { done: TEXT.revoked_done })) close();
}

export async function openConnection(ctx, key) {
  const recent = h('div', null, loading());
  openDrawer({
    title: key.label,
    body: h('div.stack', null,
      facts([
        [TEXT.status, mark(KEY_STATUS[key.status])],
        [TEXT.scope, describeScope(key.scope)],
        [TEXT.client, key.client_hint || TEXT.unnamed],
        [TEXT.seen, lastSeen(key.last_seen)],
        [TEXT.tool, key.last_client],
        [TEXT.model, key.last_model],
        [TEXT.created, formatDate(key.created_at)],
        key.revoked_at ? [TEXT.revoked, formatDate(key.revoked_at)] : [TEXT.expires, formatDate(key.expires_at)],
        [TEXT.ending, h('span.num', null, key.hint)],
      ]),
      panel({ title: TEXT.recent, body: recent })),
    foot: key.status === 'active' && (({ close }) => button(TEXT.revoke, { variant: 'danger', onclick: (node) => revoke(ctx, key, node, close) })),
  });
  try {
    fill(recent, recentTasks(await findRecent(ctx, key)));
  } catch (error) {
    fill(recent, errorState(error));
  }
}
