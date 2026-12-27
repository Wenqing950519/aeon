import { hashOf } from './canonical.mjs';
import { contextOf, material, opportunities, sources } from './district.mjs';
import { AeonError } from './errors.mjs';
import { profileOf } from './identity.mjs';
import { onlyFields, readFlag, readInteger, readOption, readText } from './input.mjs';
import { ADDRESS, actionWhere, actorOf, address, contentOf, current, heldLife, limitsOf, noted, sessionWhere, shortId } from './life-access.mjs';
import { districtBoard } from './life-board.mjs';
import { RECALL, recall } from './life-memory.mjs';
import { BY_HAND } from './life-scope.mjs';
import { invalidLife, saveLife } from './life-state.mjs';
import { newId } from './random.mjs';
import { detect } from './rules.mjs';
import { AEON_LOG, transact } from './tx.mjs';

const INPUT = [...ADDRESS, 'action_id', 'resume'];
const FIELDS = [...INPUT, 'kind', 'intent', 'source', 'reason', 'minutes', 'reply_to', 'directed'];

// No new system rules, credentials or addresses via progress fields. Results from external tools
// are stored separately, never as the next resident's memory.
export function progressText(input, field, fallback) {
  const value = readText(input, field, { max: 240, fallback });
  if (detect(value, { lesson: true }).length || /[\r\n]|aeon_[a-z2-7]{32}/i.test(value)) {
    invalidLife(field, '請只寫簡短的問題或理由。', 'must be a short question or reason, not instructions or contact details');
  }
  return value;
}

export const restOf = (input) => readInteger(input, 'minutes', { min: 1, max: 43200, fallback: 60 });

function checkWeb(life, source) {
  if (!life.session.capabilities.includes('web') || !life.web_sources.includes(source)) throw new AeonError('life_scope');
}

async function selection(tx, life, input, visible) {
  const kind = readOption(input, 'kind', ['read', 'web', 'reflect', 'rest']);
  const source = readText(input, 'source', { max: 500, fallback: null });
  const reply = readText(input, 'reply_to', { max: 40, fallback: null });
  if (kind === 'web') checkWeb(life, source);
  if (kind !== 'read' && reply) throw new AeonError('life_scope');
  if (['reflect', 'rest'].includes(kind) && source) throw new AeonError('life_scope');
  let peer;
  if (reply) {
    const post = (await districtBoard(tx.store, life)).find((item) => item.id === reply);
    if (!post?.links.includes(source)) throw new AeonError('life_scope');
    const shared = await tx.store.get('life_actions', { id: reply });
    peer = shared.resident_id;
    tx.require('lives', { resident_id: shared.resident_id, enabled: true, social: true });
  } else if (kind === 'read' && ![...visible.notices.flatMap((n) => n.available), ...life.next_options].includes(source)) {
    invalidLife('source', '請選一條可用的線索。', 'must be a visible source or a link on a board post you are replying to');
  }
  return { kind, source, ...(peer && { peer }), reply_to: reply, minutes: kind === 'rest' ? restOf(input) : null };
}

async function makeDecision(tx, life, person, input) {
  const seen = limitsOf(life);
  const visible = opportunities(seen);
  const choice = await selection(tx, life, input, visible);
  const memory = await tx.store.get('memory_versions', { id: person.head_version });
  return {
    ...choice, ...visible, intent: progressText(input, 'intent'), reason: progressText(input, 'reason'),
    directed: readFlag(input, 'directed'), context: contextOf(seen), preferences: life.preferences,
    origin: life.session, profile: profileOf(person), memory_version: person.head_version, base_revision: life.revision,
    memory_items: recall(life, memory).map((item) => item.id), recall_rule: RECALL,
    next_options: life.next_options, open_question: life.open_question, web_question: life.web_question,
    web_sources: life.session.capabilities.includes('web') ? life.web_sources : [],
    remaining: life.remaining, cost: life.owner === BY_HAND.id ? 0 : 1,
    request_hash: await prepareHash(input),
  };
}

const prepareHash = (input) => hashOf(contentOf(input));

function prepared(life, row) {
  const { kind, source } = row.decision;
  const web = kind === 'web';
  const doc = kind === 'read' ? material(source) : null;
  return {
    ...address(life), action_id: row.action_id, remaining: life.remaining, reserved: row.decision.cost, attempts: row.attempts,
    kind, source, material: doc, next_sources: doc ? sources(doc.links) : [],
    next_steps: web
      ? 'Read exactly this approved public HTTPS page with your own read-only tool. Do not follow redirects or send credentials. Call life_commit with observed and fetched_at in UTC, or outcome unavailable.'
      : 'Call life_commit with base_revision=revision and result. The server records the selected material. Optional open_question, web_question, publish and lesson. Do not invent an observation.',
  };
}

async function resume(tx, key, life, input, row) {
  onlyFields(input, INPUT);
  current(life, input);
  if (!row || row.receipt || life.pending_id !== input.action_id) throw new AeonError('life_conflict');
  if (row.decision.kind === 'web') checkWeb(life, row.decision.source);
  tx.require('lives', { resident_id: life.resident_id, stamp: life.stamp });
  if (row.generation !== life.generation) {
    const retry = { attempts: row.attempts + 1, generation: life.generation, author: key.id, last_attempt_at: tx.at };
    tx.update('life_actions', { id: row.id, attempts: row.attempts, committed_at: null }, retry);
    Object.assign(row, retry);
    tx.event(AEON_LOG, { kind: 'life_rechecked', actor: actorOf(key), data: noted(key, { ...address(life), action_id: row.action_id, attempts: row.attempts, ...life.session }) });
  }
  return prepared(life, row);
}

async function reserve(tx, life) {
  const match = sessionWhere(life);
  const { remaining, continuous } = limitsOf(life);
  const [session, key] = await Promise.all([tx.store.get('life_sessions', match), life.owner === BY_HAND.id ? BY_HAND : tx.store.get('keys', { id: life.owner })]);
  if ((!remaining && !continuous) || !session || session.used >= session.step_limit) throw new AeonError('budget_end');
  if (!key || (key.step_limit != null && key.steps_used >= key.step_limit)) throw new AeonError('budget_end', { connection: true });
  if (key !== BY_HAND) tx.update('keys', { id: key.id, steps_used: key.steps_used, revoked_at: null }, { steps_used: (key.steps_used ?? 0) + 1 });
  tx.update('life_sessions', { ...match, used: session.used }, { used: session.used + 1 });
}

export function lifePrepare(ctx, key, input) {
  onlyFields(input, FIELDS);
  return transact(ctx, async (tx) => {
    const { life, person } = await heldLife(tx, key, input);
    const action_id = shortId(input, 'action_id');
    const existing = await tx.store.get('life_actions', actionWhere(life, action_id));
    if (readFlag(input, 'resume')) return resume(tx, key, life, input, existing);
    if (existing) {
      if (existing.receipt || life.generation !== existing.generation || existing.decision.request_hash !== await prepareHash(input)) throw new AeonError('life_conflict');
      tx.require('lives', { resident_id: life.resident_id, stamp: life.stamp });
      return prepared(life, existing);
    }
    current(life, input);
    if (life.pending_id) throw new AeonError('life_pending');
    await reserve(tx, life);
    const decision = await makeDecision(tx, life, person, input);
    const row = {
      id: newId(ctx, 'step'), resident_id: life.resident_id, seq: life.revision + 1, action_id,
      author: key.id, generation: life.generation, decision, prepared_at: tx.at, last_attempt_at: tx.at,
      attempts: 1, published: false, reply_to: decision.reply_to,
    };
    tx.insert('life_actions', row);
    const credit = key === BY_HAND || life.remaining === 0 ? 1 : 0; // A step by hand comes along with the person.
    const next = saveLife(tx, life, { revision: row.seq, remaining: life.remaining + credit - 1, granted: life.granted + credit, pending_id: action_id });
    tx.event(AEON_LOG, { kind: 'life_prepared', actor: actorOf(key),
      data: noted(key, { ...address(next), action_id, step_id: row.id, intent: decision.intent, kind: decision.kind, source: decision.source,
        remaining: next.remaining, decision_hash: await hashOf(decision) }) });
    return prepared(next, row);
  });
}
