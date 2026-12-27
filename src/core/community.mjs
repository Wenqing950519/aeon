// A shared item contains only the words explicitly offered for sharing. No activity
// row, project, private note, memory, access token or model identity goes to a peer.
import { AeonError } from './errors.mjs';
import { onlyFields, readObject, readOption, readText } from './input.mjs';
import { withheldQuotes } from './life-memory.mjs';
import { newId, seededRng } from './random.mjs';
import { detect } from './rules.mjs';
import { AEON_LOG } from './tx.mjs';

const MAX_REPLIES = 24;
const RECENT = 24;
const keyOf = (id) => 'community:' + id;
const indexOf = (id) => 'community:index:' + id;
const denied = () => { throw new AeonError('life_scope'); };
const own = (entries, id) => entries.find(({ author }) => author === id);

// New residents who only ever received temporary steps have no personal preference
// yet. A later individual setting (including turning sharing off) always wins.
async function members(store, me, session) {
  const ids = session?.resident_ids;
  if (!session?.social || !ids?.includes(me)) return new Map();
  const [people, lives, latest] = await store.readAll([
    { table: 'residents', where: { id: { in: ids }, status: 'active' }, columns: ['id', 'name', 'demo'] },
    { table: 'lives', where: { resident_id: { in: ids } }, columns: ['resident_id', 'enabled', 'social', 'stamp'] },
    { table: 'events', where: { world_id: AEON_LOG, kind: 'life_configured', about: { in: ids } },
      per: 'about', order: '-seq', limit: 1, columns: ['about', 'data'] },
  ]);
  const temporary = new Set(latest.filter(({ data }) => data.via === 'exploration').map((item) => item.about));
  const social = new Map(lives.filter((row) => (row.enabled || session.grant > 0)
    && (row.social || temporary.has(row.resident_id))).map((row) => [row.resident_id, row.stamp]));
  const viewer = people.find((row) => row.id === me);
  if (!viewer || !social.has(me)) return new Map();
  const allowed = people.filter(({ id, demo }) => demo === viewer.demo && social.has(id) && id.startsWith('res_'));
  return new Map(allowed.map(({ id, name, demo }) => [id, { id, name, demo, stamp: social.get(id) }]));
}

function visible(thread, group, me) {
  if (!thread || !group.has(thread.author)) return false;
  if (thread.action === 'propose') return true;
  return thread.action === 'invite' && group.has(thread.to) && (thread.author === me || thread.to === me);
}

function shared(thread, group, me) {
  const { id, action, author, text, at, status, to, resource, commitment } = thread;
  const allowed = (rows) => {
    const entries = rows.filter((row) => group.has(row.author));
    // Keep the viewer's own commitment visible even on a busy proposal.
    const mine = own(entries, me);
    return [...(mine ? [mine] : []), ...entries.filter((row) => row !== mine).slice(-3)];
  };
  return { id, action, author, text, at, status, ...(to && { to }), ...(resource && { resource }), ...(commitment && { commitment }),
    replies: allowed(thread.replies), withdrawals: allowed(thread.withdrawals), fulfillments: allowed(thread.fulfillments) };
}

async function entries(store, keys) {
  const unique = [...new Set(keys)];
  const rows = unique.length ? await store.list('settings', { where: { key: { in: unique } } }) : [];
  return new Map(rows.map(({ key, value }) => [key, value]));
}

// Search the durable publications, not the rotating front page. Apply the
// current group's sharing choices even to old publications. Invitations never
// enter this index, including for someone who took part in the invitation.
export async function* publicWorks(tx, life, exploration) {
  const me = life.resident_id;
  const group = await members(tx.store, me, exploration);
  if (!group.has(me)) return;
  const prefix = keyOf('work_');
  const batch = 100;
  let cursor = prefix;
  for (;;) {
    const where = { key: { gt: cursor, lte: prefix + '~' } };
    const rows = await tx.store.list('settings', { where, order: 'key', limit: batch });
    const works = rows.filter(({ key, value }) => key === keyOf(value?.id) && group.has(value?.author));
    const threads = await entries(tx.store, works.flatMap(({ value }) => value.thread ? [keyOf(value.thread)] : []));
    for (const row of works) {
      const { id, author, text, at, thread } = row.value;
      const topic = threads.get(keyOf(thread));
      if (thread && (topic?.action !== 'propose' || topic.to || !visible(topic, group, me))) continue;
      // Pin only the work and people used in the final search results.
      const pin = () => {
        tx.require('settings', row);
        for (const person of new Set([me, author, ...(thread ? [topic.author] : [])])) requireMember(tx, group, person);
        if (thread) tx.require('settings', { key: keyOf(thread), value: topic });
      };
      yield { id, author, text, at, visibility: 'public', ...(thread && { thread }), pin };
    }
    if (rows.length < batch) break;
    cursor = rows.at(-1).key;
  }
}

// The history is durable. Only short lists of references are examined on a visit.
// Invitations have a private index; public entries rotate with the viewer and step.
export async function communityView(store, life, exploration) {
  const me = life.resident_id;
  const group = await members(store, me, exploration);
  if (!group.has(me)) return { enabled: false, people: [], works: [], threads: [] };
  const random = seededRng([exploration.id, me, life.revision].join('/'));
  const peers = random.shuffle([...group.keys()].filter((id) => id !== me));
  const people = peers.slice(0, 24).map((id) => ({ id, name: group.get(id).name }));
  const lists = await entries(store, [me, ...peers].map(indexOf));
  const mine = lists.get(indexOf(me)) ?? {};
  const recent = (values = [], limit = 4) => [...values.slice(0, 2), ...random.shuffle(values.slice(2)).slice(0, limit - 2)];
  const sample = (name) => random.shuffle(peers.flatMap((id) => recent(lists.get(indexOf(id))?.[name], 3))).slice(0, 6);
  const workIds = [...recent(mine.joint, 3), ...recent(mine.works, 3), ...sample('works')];
  const saved = await entries(store, workIds.map(keyOf));
  const candidates = workIds.map((id) => saved.get(keyOf(id))).filter((item) => item && group.has(item.author));
  const ids = [...new Set([...recent(mine.personal), ...recent(mine.proposals, 2), ...sample('proposals')])];
  const linked = candidates.map((item) => item.thread).filter(Boolean);
  const discussions = await entries(store, [...ids, ...linked].map(keyOf));
  const seen = (id) => visible(discussions.get(keyOf(id)), group, me);
  const works = candidates.filter((item) => !item.thread || seen(item.thread)).slice(0, 8).map(({ id, author, text, at, thread }) => {
    const visibility = thread && discussions.get(keyOf(thread)).to ? 'participants' : 'public';
    return { id, author, text, at, visibility, ...(thread && { thread }) };
  });
  const threads = ids.filter(seen).slice(0, 8).map((id) => shared(discussions.get(keyOf(id)), group, me));
  return { enabled: true, people, works, threads };
}

const FIELDS = {
  invite: ['to', 'commitment'], reply: ['thread', 'answer', 'commitment'], withdraw: ['thread'],
  propose: ['resource', 'commitment'], publish: ['thread'], fulfill: ['thread', 'work'],
};

function content(raw) {
  const input = readObject({ tool: raw }, 'tool');
  const action = readOption(input, 'action', Object.keys(FIELDS));
  onlyFields(input, ['action', 'text', ...FIELDS[action]]);
  const tool = { action };
  if (action !== 'withdraw' || input.text !== undefined) tool.text = readText(input, 'text', { max: action === 'publish' ? 500 : 240 });
  if (action === 'invite') tool.to = readText(input, 'to', { max: 40 });
  if (action === 'reply') tool.answer = readOption(input, 'answer', ['accept', 'decline']);
  if (['reply', 'withdraw', 'fulfill'].includes(action) || input.thread !== undefined) tool.thread = readText(input, 'thread', { max: 40 });
  if (input.work !== undefined) tool.work = readText(input, 'work', { max: 40 });
  if (input.resource !== undefined) tool.resource = readText(input, 'resource', { max: 120 });
  if (input.commitment !== undefined) tool.commitment = readText(input, 'commitment', { max: 200 });
  if (tool.answer === 'decline' && tool.commitment) denied();
  return tool;
}

async function checkText(store, id, tool) {
  const words = [tool.text, tool.commitment, tool.resource].filter(Boolean);
  if (!words.length) return;
  const hidden = await withheldQuotes(store, id);
  const credential = /aeon_[a-z2-7]{32}|[a-z2-7]{5}(?:-[a-z2-7]{5}){3}/i;
  if (words.some((text) => credential.test(text.normalize('NFKC')) || detect(text, { lesson: true }).length || hidden(text))) denied();
}

function checkParticipation(thread, me, action) {
  if (['withdrawn', 'declined'].includes(thread.status) || own(thread.withdrawals, me)) denied();
  const reply = own(thread.replies, me);
  const creator = thread.author === me;
  if (action === 'reply') {
    if (creator || reply || thread.replies.length >= MAX_REPLIES) denied();
    return;
  }
  if (!creator && reply?.answer !== 'accept') denied();
  if (action === 'withdraw') return;
  if (thread.resource || thread.status === 'invited') denied();
  if (action === 'fulfill' && (!(creator ? thread.commitment : reply.commitment) || own(thread.fulfillments, me))) denied();
}

// Pin every person the write depends on, without requiring unrelated residents to
// stand still. The calling visit transaction owns the reservation and its clock.
function requireMember(tx, group, id) {
  const member = group.get(id);
  if (!member) denied();
  tx.require('residents', { id, demo: member.demo, status: 'active' });
  tx.require('lives', { resident_id: id, stamp: member.stamp });
}

async function verify(tx, life, exploration, input) {
  const me = life.resident_id;
  const tool = content(input);
  const group = await members(tx.store, me, exploration);
  requireMember(tx, group, me);
  await checkText(tx.store, me, tool);
  if (tool.to) {
    if (tool.to === me) denied();
    requireMember(tx, group, tool.to);
  }
  if (!tool.thread) return { tool };
  if (!/^thread_[a-z2-7]{10}$/.test(tool.thread)) denied();
  const row = await tx.store.get('settings', { key: keyOf(tool.thread) });
  const thread = row?.value;
  if (!visible(thread, group, me)) denied();
  for (const id of [thread.author, thread.to].filter((id) => id && id !== me)) requireMember(tx, group, id);
  checkParticipation(thread, me, tool.action);
  if (tool.work) {
    if (!/^work_[a-z2-7]{10}$/.test(tool.work)) denied();
    const work = await tx.store.get('settings', { key: keyOf(tool.work) });
    if (work?.value.author !== me || (work.value.thread && work.value.thread !== thread.id)) denied();
    tx.require('settings', work);
  }
  tx.require('settings', row);
  return { tool, row };
}

export async function planCommunity(tx, life, exploration, tool) {
  return (await verify(tx, life, exploration, tool)).tool;
}

async function remember(tx, owner, list, id) {
  const key = indexOf(owner);
  const row = await tx.store.get('settings', { key });
  const entries = row?.value?.[list] ?? [];
  const value = { ...row?.value, [list]: [id, ...entries.filter((item) => item !== id)].slice(0, RECENT) };
  if (row) tx.update('settings', row, { value });
  else {
    tx.require('settings', { key }, 0);
    tx.insert('settings', { key, value });
  }
}

async function startThread(tx, author, tool) {
  const id = newId(tx.ctx, 'thread');
  const status = tool.to ? 'invited' : tool.resource ? 'pending_review' : 'open';
  const value = { ...tool, id, author, status, at: tx.at, replies: [], withdrawals: [], fulfillments: [] };
  tx.insert('settings', { key: keyOf(id), value });
  await remember(tx, author, tool.to ? 'personal' : 'proposals', id);
  if (tool.to) await remember(tx, tool.to, 'personal', id);
  return { thread: id, thread_status: status, ...(tool.resource && { approval: 'pending' }) };
}

async function shareWork(tx, author, { text, thread }, discussion) {
  const id = newId(tx.ctx, 'work');
  const value = { id, author, text, at: tx.at, ...(thread && { thread }) };
  tx.insert('settings', { key: keyOf(id), value });
  const partner = discussion?.value.to;
  const owners = partner ? [partner, discussion.value.author] : [author];
  for (const owner of owners) await remember(tx, owner, partner ? 'joint' : 'works', id);
  return { work: id, ...(thread && { thread }) };
}

const collections = { reply: 'replies', withdraw: 'withdrawals', fulfill: 'fulfillments' };

async function respond(tx, author, { action, thread, ...words }, row) {
  const value = { ...row.value };
  const field = collections[action];
  value[field] = [...value[field], { author, at: tx.at, ...words }];
  if (action === 'withdraw' && (value.to || value.author === author)) value.status = 'withdrawn';
  if (action === 'reply' && value.to) value.status = words.answer === 'accept' ? 'accepted' : 'declined';
  tx.update('settings', row, { value });
  const interested = new Set([author, value.author, value.to].filter(Boolean));
  for (const owner of interested) await remember(tx, owner, 'personal', thread);
  return { thread, thread_status: value.status, ...(value.resource && { approval: 'pending' }) };
}

const LABELS = { invite: '已送出邀請', reply: '已回應', withdraw: '已退出', publish: '已分享作品', propose: '已提出提案', fulfill: '已留下履行回報' };

export async function saveCommunity(tx, life, exploration, row) {
  if (!row.id || row.resident_id !== life.resident_id) denied();
  const { tool, row: discussion } = await verify(tx, life, exploration, row.decision.tool);
  const { action } = tool;
  const author = life.resident_id;
  let saved;
  if (action === 'publish') saved = await shareWork(tx, author, tool, discussion);
  else if (collections[action]) saved = await respond(tx, author, tool, discussion);
  else saved = await startThread(tx, author, tool);
  const data = { resident_id: author, step_id: row.id, action_id: row.action_id, ...saved };
  tx.event(AEON_LOG, { kind: 'community_' + action, actor: { kind: 'key', id: exploration.id }, data });
  const summary = LABELS[action] + (saved.approval ? '，資源仍待審核' : '');
  return { action, status: 'ok', summary, ...saved };
}
