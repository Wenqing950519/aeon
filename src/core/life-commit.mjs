import { hashOf } from './canonical.mjs';
import { EDITION, eligible, material, titleOf } from './district.mjs';
import { saveDiscovery, viaSearch } from './discovery.mjs';
import { AeonError } from './errors.mjs';
import { countCompletion, timedFor } from './exploration.mjs';
import { GROWTH_VERSION } from './growth.mjs';
import { pinPerson } from './identity.mjs';
import { onlyFields, readFlag, readObject, readOption, readText } from './input.mjs';
import { proposeLedgerOps } from './ledgers.mjs';
import { proposeLesson } from './lessons.mjs';
import { pageReference } from './library.mjs';
import { ADDRESS, actionWhere, actorOf, address, checkAccess, contentOf, current, noted, recordYield, requireWriter, shortId } from './life-access.mjs';
import { progressText } from './life-prepare.mjs';
import { afterCommit } from './life-history.mjs';
import { quoteFilter, withheldQuotes } from './life-memory.mjs';
import { BY_HAND } from './life-scope.mjs';
import { free, invalidLife, saveLife } from './life-state.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

function reported(tx, row, input) {
  const time = Date.parse(input.fetched_at);
  if (!Number.isFinite(time) || time < Date.parse(row.last_attempt_at) - 60000 || time > tx.now + 60000) {
    invalidLife('fetched_at', '請填寫這次讀取的時間。', 'must be the UTC time of this attempt');
  }
  const observed = readText(input, 'observed', { max: 500 });
  if (/https?:\/\/|aeon_[a-z2-7]{32}/i.test(observed)) invalidLife('observed', '請去除網址或私人資料。', 'must omit URLs and credentials');
  return { observed, fetched_at: isoTime(time), verification: 'reported' };
}

function goalChange(input, life, row) {
  if (input.goal === undefined) return {};
  if (!['read', 'discover'].includes(row.decision.kind) || row.decision.directed || row.attempts > 1) throw new AeonError('life_scope');
  const value = readObject(input, 'goal');
  const action = readOption(value, 'action', ['set', 'complete', 'drop']);
  onlyFields(value, action === 'set' ? ['action', 'text'] : ['action']);
  if (action === 'set') return { goal: { action, text: progressText(value, 'text') } };
  if (!life.last?.growth?.goal) invalidLife('goal', '目前沒有進行中的目標。', 'no active goal');
  return { goal: { action } };
}

function resultOf(tx, life, row, input) {
  const { kind, source: raw } = row.decision;
  const source = kind === 'read' ? `${EDITION}/${raw}` : raw;
  const outcome = readOption(input, 'outcome', ['ok', 'unavailable', 'unknown'], 'ok');
  if (outcome !== 'ok') {
    onlyFields(input, ['outcome']);
    return { source, outcome, verification: 'unknown', observed: null, fetched_at: null };
  }
  const fields = ['outcome', 'open_question', 'web_question', 'lesson', 'publish', 'goal'];
  onlyFields(input, kind === 'web' ? [...fields, 'observed', 'fetched_at'] : fields);
  const published = readFlag(input, 'publish');
  if (published && (!life.social || (!life.enabled && life.session?.exploration) || kind !== 'read')) throw new AeonError('life_scope');
  const result = {
    ...goalChange(input, life, row),
    source, outcome, published, observed: null, verification: 'reflection', fetched_at: null,
    open_question: progressText(input, 'open_question', input.open_question === '' ? '' : life.open_question),
    web_question: progressText(input, 'web_question', input.web_question === '' ? '' : life.web_question),
  };
  if (kind === 'web') return { ...result, ...reported(tx, row, input) };
  if (kind === 'rest') result.verification = 'rest';
  if (kind === 'read') Object.assign(result, { observed: material(raw).text, verification: 'offline', fetched_at: row.last_attempt_at });
  return result;
}

// The activity keeps its original verification for replay. Only the lesson
// distinguishes a confirmed local reading from a web report or an unverified claim.
async function lessonSource(row, result, lesson) {
  const { decision } = row;
  if (decision.kind === 'web' || viaSearch(decision)) return { verification: 'reported_web' };
  const page = result.discovery;
  if (decision.tool?.action === 'library' && page?.status === 'ok' && page.text.trim()
      && lesson.page_ref === await pageReference(row, page)) {
    return { verification: 'library_curated', book_id: page.book_id, page: page.page, title: page.title };
  }
  const shared = decision.peer || result.published || decision.tool?.action === 'reply';
  return { verification: shared ? 'community' : result.verification, title: titleOf(decision.source) };
}

async function learning(tx, life, row, result, input) {
  if (input.lesson === undefined) return null;
  const lesson = readObject(input, 'lesson');
  onlyFields(lesson, ['text', 'kind', 'importance', 'page_ref', 'ops']);
  const { owner, session, resident_id } = life;
  const who = { actor: actorOf({ id: owner }), key_id: owner, via: 'life', client: session.client, model: session.model };
  const source = await lessonSource(row, result, lesson);
  const task = { id: null, resident_id, world_id: null, round: 0, life: {
    action_id: row.action_id, source: result.source, step: (row.seq + 1) / 2,
    ...source, ...await proposeLedgerOps(tx.store, row, result, source, lesson),
  } };
  const { id, status } = await proposeLesson(tx, { task, who, input: lesson });
  return { id, status };
}

async function classify(tx, row, result) {
  if (result.outcome !== 'ok') return null;
  const entry = eligible(row.decision);
  if (!entry) return null;
  const match = { resident_id: row.resident_id, opportunity: entry.opportunity };
  return await tx.store.get('life_actions', match) ? null : entry;
}

async function checkQuestions(store, life, input, result) {
  const changed = ['open_question', 'web_question'].filter((field) => result[field] && result[field] !== life[field]);
  if (!changed.length && !result.goal?.text) return;
  const hidden = [];
  if (typeof input.lesson?.text === 'string') hidden.push(input.lesson.text);
  if (result.verification === 'reported') hidden.push(result.observed);
  const discovery = result.discovery;
  if (discovery) {
    const excerpts = [discovery.text, discovery.query, ...(discovery.results ?? []).map((hit) => hit.summary),
      ...(discovery.hits ?? []).map((hit) => hit.text)];
    hidden.push(...excerpts.filter(Boolean));
  }
  const withheld = await withheldQuotes(store, life.resident_id, hidden);
  if (result.goal?.text && withheld(result.goal.text)) invalidLife('goal', '目標不可抄入待審心得。', 'cannot quote a withheld lesson');
  for (const field of changed) {
    if (withheld(result[field])) {
      invalidLife(field, '問題請和待審心得或網頁內容分開寫。', 'must not copy an unreviewed lesson or web observation. Leave only the question.');
    }
  }
}

function privateLesson(tool, input) {
  if (typeof input.lesson?.text !== 'string') return;
  const matches = quoteFilter([], [input.lesson.text]);
  if ([tool.text, tool.commitment, tool.resource].some((text) => text && matches(text))) {
    invalidLife('lesson', '請把待審心得和這次分享的文字分開。', 'do not share a private lesson');
  }
}

async function outcomeOf(tx, life, row, input, scope) {
  const result = resultOf(tx, life, row, input);
  if (result.published && scope && !scope.social) throw new AeonError('life_scope');
  if (row.decision.kind === 'discover' && result.outcome === 'ok') {
    privateLesson(row.decision.tool, input);
    const discovery = await saveDiscovery(tx, life, scope, row);
    result.discovery = discovery;
    result.verification = 'discovery';
    if (discovery.status !== 'ok') {
      result.outcome = 'unavailable';
      if (viaSearch(row.decision)) result.web_question = life.web_question || row.decision.intent;
    }
  }
  await checkQuestions(tx.store, life, input, result);
  return result;
}

async function record(tx, life, row, input, { payload_hash, scope }) {
  const result = await outcomeOf(tx, life, row, input, scope);
  countCompletion(tx, scope, row.decision, result);
  const evidence = await classify(tx, row, result);
  const lesson = await learning(tx, life, row, result, input);
  result.growth_version = GROWTH_VERSION;
  result.environment = { client: life.session.client, model: life.session.model };
  const changes = afterCommit(life, row, result, evidence, tx.at);
  // A person takes just this one step. Saving and yielding in one batch leaves no visit behind if the page goes away.
  const byHand = life.owner === BY_HAND.id;
  const next = saveLife(tx, life, { ...changes, ...(changes.wake_at || byHand ? free : {}) });
  const receipt = {
    ...address(next), action_id: row.action_id, accepted: true, replayed: false, remaining: next.remaining,
    ...(result.discovery && { discovery: result.discovery }),
    at: tx.at, outcome: result.outcome, released: !next.owner, lesson,
    next_steps: byHand ? 'Saved and released.' : next.owner ? 'Saved. Call life_next with the same request_id for the latest packet, or call life_yield.' : 'Rest recorded and released. Do not wake this resident until due.',
  };
  const saved = {
    result, committed_at: tx.at, receipt, payload_hash, author: life.owner, generation: life.generation,
    opportunity: evidence?.opportunity ?? null, preference: evidence?.context ?? null, published: Boolean(result.published),
    read_source: result.verification === 'offline' ? row.decision.source : null,
  };
  tx.update('life_actions', { id: row.id, committed_at: null, generation: row.generation }, saved);
  const author = { id: life.owner };
  tx.event(AEON_LOG, { kind: 'life_committed', actor: actorOf(author),
    data: noted(author, { ...address(next), action_id: row.action_id, kind: row.decision.kind, outcome: result.outcome, source: result.source,
      remaining: next.remaining, continuous: next.continuous, evidence, result_hash: await hashOf(saved) }) });
  if (byHand && !changes.wake_at) recordYield(tx, BY_HAND, next);
  return receipt;
}

export async function lifeCommit(ctx, key, input) {
  onlyFields(input, [...ADDRESS, 'action_id', 'result']);
  const resident_id = readText(input, 'resident_id', { max: 40 });
  const action = shortId(input, 'action_id');
  const digest = await hashOf(contentOf(input));
  return transact(ctx, async (tx) => {
    await checkAccess(tx, key, resident_id);
    // Get the write position before the receipt. A concurrent commit will either be
    // visible here, or hit the guarded update and retry against the saved receipt.
    const life = await tx.store.get('lives', { resident_id });
    const row = await tx.store.get('life_actions', actionWhere({ resident_id }, action));
    // Even after another lease has begun, the same author may recover only this exact receipt.
    if (row?.receipt) {
      if (row.author !== key.id || digest !== row.payload_hash) throw new AeonError('life_conflict');
      return { ...row.receipt, replayed: true };
    }
    const scope = await timedFor(tx, key, 'commit');
    requireWriter(life, key, input, tx.at);
    await pinPerson(tx, resident_id);
    current(life, input);
    if (!row || life.pending_id !== action) throw new AeonError('life_pending');
    const result = readObject(input, 'result');
    if (result.outcome !== 'unknown' && (row.generation !== life.generation || row.author !== key.id)) throw new AeonError('life_stale');
    return record(tx, life, row, result, { payload_hash: digest, scope });
  });
}
