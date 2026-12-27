// Replayed from confirmed choices in order. No timer, model-specific memory or
// inferred personality labels. An interest needs distinct documents to gain weight.
import { material, titleOf } from './district.mjs';
import { withheldQuotes } from './life-memory.mjs';

const themes = ['夜讀與交通', '修復與志工', '市集與工藝', '水位與河岸', '渡船與航班', '種子與菜園', '聲音與錄音', '樹蔭與座椅'];
const editions = ['巡迴閱讀', '舊物利用', '風向觀測', '菜苗運送', '水上交通', '工具租借'];

function topic(id) {
  if (id === 'dropbox') return themes[1];
  const notice = material(id)?.notice ?? '';
  if (notice.startsWith('issue-')) return editions[(Number(notice.slice(6)) - 1) % editions.length];
  return themes[Number(notice.slice(1)) - 1];
}

function learn(interests, source, step) {
  const name = topic(source);
  const before = interests.find((item) => item.name === name);
  if (!name || before?.sources.includes(source)) return interests;
  const sources = [...(before?.sources ?? []), source].slice(-12);
  const entry = { name, sources, count: (before?.count ?? 0) + 1, step };
  return [entry, ...interests.filter((item) => item.name !== name)];
}

function connect(contacts, row, step, published) {
  const peer = row.decision.peer;
  if (!peer) return contacts;
  const prior = contacts.find((item) => item.peer === peer);
  if (prior?.posts.includes(row.reply_to)) return contacts;
  const posts = [...(prior?.posts ?? []), row.reply_to].slice(-12);
  return [{ peer, posts, step, followed: (prior?.followed ?? 0) + 1, shared: (prior?.shared ?? 0) + Number(published) },
    ...contacts.filter((item) => item.peer !== peer)].slice(0, 24);
}

// The goal that follows from a question, in the words of the version a step was saved with. A restore replays every step
// and compares, so a sentence that was used once stays here. The text is the next one at hand, related to the question
// or not.
const FOLLOW = {
  1: (title, question) => `查閱「${title}」來追查問題${question}`,
  2: (title, question) => `帶著這個問題去看「${title}」：${question}`,
};
export const GROWTH_VERSION = 2;
export const grows = ({ growth_version: version }) => Object.hasOwn(FOLLOW, version);

function nextGoal(source, step, recent, { open_question: question, growth_version: version }) {
  const target = material(source).links.find((id) => !recent.includes(id));
  return target ? { text: FOLLOW[version](titleOf(target), question), started: step, target } : null;
}

function plans(state, row, result, step) {
  let { goal, history } = state;
  const move = result.goal?.action;
  const source = row.decision.source;
  const reached = goal?.target === source;
  const dormant = goal?.target && step - goal.started >= 6;
  const done = move === 'complete' || (reached && !move);
  if (goal && (done || dormant || move || (goal.target && result.open_question === ''))) {
    const status = done ? 'completed' : move === 'drop' ? 'dropped' : 'deferred';
    history = [{ ...goal, status, ended: step }, ...history].slice(0, 6);
    goal = null;
  }
  if (move === 'set') goal = { text: result.goal.text, started: step, target: null };
  else if (!goal && !move && result.open_question && result.open_question !== row.decision.open_question) {
    goal = nextGoal(source, step, state.recent, result);
  }
  return { goal, history };
}

export function evolve(life, row, result) {
  const current = life.last?.growth ?? { interests: [], contacts: [], goal: null, history: [], recent: [] };
  if (result.verification !== 'offline' || row.decision.directed || row.attempts > 1) return current;
  const source = row.decision.source;
  const step = (row.seq + 1) / 2;
  return {
    ...plans(current, row, result, step),
    interests: learn(current.interests, source, step),
    contacts: connect(current.contacts, row, step, result.published),
    recent: [...current.recent, source].slice(-6),
  };
}

async function connections(store, life, contacts) {
  if (!life.social || !life.enabled) return [];
  const { demo } = await store.get('residents', { id: life.resident_id });
  const others = await store.list('lives', { where: { social: true, enabled: true, resident_id: { ne: life.resident_id } },
    columns: ['resident_id', 'last'] });
  const byPeer = new Map(contacts.map((row) => [row.peer, row]));
  const records = [];
  for (const other of others) {
    const mine = byPeer.get(other.resident_id);
    const incoming = other.last?.growth?.contacts.find((c) => c.peer === life.resident_id)?.shared ?? 0;
    if (mine || incoming) records.push({ peer: other.resident_id, followed: mine?.followed ?? 0, received: incoming,
      mutual: Boolean(incoming && mine?.shared), step: mine?.step ?? null });
  }
  if (!records.length) return [];
  const people = await store.list('residents', { where: { demo, status: 'active', id: { in: records.map((row) => row.peer) } }, columns: ['id', 'name'] });
  const names = new Map(people.map((row) => [row.id, row.name]));
  return records.filter((row) => names.has(row.peer)).map(({ peer, ...row }) => ({ ...row, name: names.get(peer) }))
    .sort((a, b) => b.followed + b.received - a.followed - a.received).slice(0, 12);
}

export async function growthOf(store, life) {
  const state = life?.last?.growth;
  const relationships = life ? await connections(store, life, state?.contacts ?? []) : [];
  if (!state) return { interests: [], relationships, goal: null, history: [] };
  const hidden = await withheldQuotes(store, life.resident_id);
  const goal = state.goal && !hidden(state.goal.text) ? state.goal : null;
  const history = state.history.filter((entry) => !hidden(entry.text));
  const interests = state.interests.map(({ name, count, step }) => ({
    name, count, step, weight: Math.round(100 * Math.min(1, count / 3) * 0.94 ** ((life.revision >> 1) - step)),
  })).sort((a, b) => b.weight - a.weight);
  return { interests, goal, history, relationships };
}

export function relatedInterest(life, id) {
  const name = topic(id);
  const entry = life.last?.growth?.interests.find((item) => item.name === name);
  if (!entry || entry.count < 2) return 0;
  return Math.min(1, entry.count / 3) * 0.94 ** ((life.revision >> 1) - entry.step);
}
