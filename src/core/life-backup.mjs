// The daily life of every resident in a backup. Each step is replayed from the log, and what comes out has to be what the
// tables say: a recalculated fingerprint alone tells nothing about the relationships between rows.
import { isFromLife } from './backup-rows.mjs';
import { SAYS, ensure } from './backup-says.mjs';
import { hashOf, sameValue } from './canonical.mjs';
import { EDITION, eligible, material } from './district.mjs';
import { isInteger } from './input.mjs';
import { verifyLedgerEvidence } from './ledgers.mjs';
import { afterCommit, emptyHistory, proposalHash } from './life-history.mjs';
import { RECALL, recall } from './life-memory.mjs';
import { BY_HAND } from './life-scope.mjs';
import { webAddress } from './life-state.mjs';
import { rowsBy, rowsById } from './lookup.mjs';
import { AEON_LOG } from './tx.mjs';
import { TABLES } from '../store/schema.mjs';
import { hasFields, isListOf, isOneOf, isText } from '../templates/soundness.mjs';

export const LIFE_KINDS = ['life_configured', 'life_taken', 'life_prepared', 'life_rechecked', 'life_committed', 'life_yielded'];
const LESSON_KINDS = ['lesson_proposed', 'lesson_approved', 'lesson_rejected'];
const EVENTS = 100; // at a time. With each comes a step and what the resident remembered then.
const LESSONS = 50;

const valid = (condition) => ensure(condition, SAYS.lives);
const natural = (n) => isInteger(n, 0, Number.MAX_SAFE_INTEGER);

// ---- One entry after the other ----

async function verifyReceipt(row, log) {
  const { result, receipt, committed_at, payload_hash, author, generation, opportunity, preference, published } = row;
  valid(receipt.action_id === row.action_id && receipt.revision === row.seq + 1 && receipt.generation === generation);
  valid(receipt.resident_id === row.resident_id && receipt.at === committed_at && receipt.outcome === result.outcome);
  valid(receipt.remaining === log.remaining && receipt.run_id === log.run_id && published === Boolean(result.published));
  const read_source = result.verification === 'offline' ? row.decision.source : null;
  valid(read_source === row.read_source);
  valid(log.result_hash === await hashOf({ result, receipt, committed_at, payload_hash, author, generation, opportunity, preference, published, read_source }));
  if (result.verification === 'offline') {
    const doc = material(row.decision.source);
    valid(doc.text === result.observed && result.source === `${EDITION}/${doc.id}`);
  } else valid(!published);
}

// Whoever took an opportunity first has it in its row. The database lets nobody else have it too.
function checkChoice(row, taken) {
  const candidate = row.result.outcome === 'ok' ? eligible(row.decision) : null;
  const evidence = candidate && !(taken.get(candidate.opportunity)?.seq < row.seq) ? candidate : null;
  valid((evidence?.opportunity ?? null) === row.opportunity && (evidence?.context ?? null) === row.preference);
  return evidence;
}

function checkSettings(state, data) {
  const { enabled, social, grant, web_sources, remaining, granted, wake_at } = data;
  valid(natural(grant) && grant <= 10000 && remaining === state.remaining + grant && granted === state.granted + grant);
  valid(web_sources.every((url) => webAddress(url) === url) && (wake_at === null || wake_at === state.wake_at));
  const continuous = data.continuous ?? 0;
  valid(continuous === 0 || continuous === 1);
  Object.assign(state, { enabled, social, web_sources, remaining, granted, wake_at, continuous });
}

// A step chosen by hand comes along with the person: it needs no leave and uses none of the steps there are.
function verifyReservation(state, remaining, actor, decision) {
  const isByHand = actor.id === BY_HAND.id;
  const extra = decision.origin?.exploration === actor.id && actor.id?.startsWith('timed_') && decision.exploration_grant === 1;
  const credit = isByHand || extra || (state.remaining === 0 && state.continuous) ? 1 : 0;
  valid((state.enabled || isByHand || extra) && natural(remaining) && remaining === state.remaining + credit - 1);
  state.granted += credit;
}

async function checkPrepared(state, row, event, index) {
  const { data, actor, at } = event;
  const { decision, resident_id: resident } = row;
  valid(!state.pending_id && row.seq === state.revision + 1 && row.seq === data.revision && row.id === data.step_id);
  const isByHand = actor.id === BY_HAND.id;
  verifyReservation(state, data.remaining, actor, decision);
  valid(row.prepared_at === at && row.reply_to === decision.reply_to);
  valid(decision.remaining === state.remaining && decision.base_revision === state.revision && decision.cost === (isByHand ? 0 : 1));
  valid(decision.open_question === state.open_question && decision.web_question === state.web_question);
  valid(sameValue(decision.next_options, state.next_options) && sameValue(decision.preferences, state.preferences));
  const memory = index.memories.get(decision.memory_version);
  valid(memory?.resident_id === resident && decision.recall_rule === RECALL);
  valid(sameValue(decision.memory_items, recall(state, memory).map((item) => item.id)));
  valid(data.decision_hash === await hashOf(decision));
  if (decision.peer) valid(row.reply_to && index.actions.get(row.reply_to)?.resident_id === decision.peer);
  if (row.reply_to) {
    const other = index.actions.get(row.reply_to);
    valid(other.published && other.resident_id !== resident && material(other.decision.source).links.includes(decision.source));
  }
  Object.assign(state, { revision: row.seq, pending_id: row.action_id, remaining: data.remaining });
  return { attempts: 1, last_attempt_at: at, author: actor.id, generation: data.generation };
}

function verifyAttempt(row, attempt) {
  valid(row.attempts === attempt.attempts && row.last_attempt_at === attempt.last_attempt_at);
  valid(row.author === attempt.author && row.generation === attempt.generation);
}

async function finishStep(state, row, event, attempt, taken) {
  const { data, actor, at } = event;
  valid(state.pending_id === row.action_id && data.revision === state.revision + 1 && data.remaining === state.remaining);
  valid(row.committed_at === at && row.generation === state.generation && row.author === actor.id);
  if (row.result.outcome === 'unknown') verifyAttempt(row, { ...attempt, generation: state.generation, author: actor.id });
  else verifyAttempt(row, attempt);
  await verifyReceipt(row, data);
  const evidence = checkChoice(row, taken);
  valid(sameValue(evidence, data.evidence));
  Object.assign(state, afterCommit(state, row, row.result, evidence, at));
}

function checkUnfinished(row, attempt) {
  valid(row.read_source === null);
  valid(!row.receipt && !row.payload_hash && !row.committed_at && !row.result && !row.published && !row.preference && !row.opportunity);
  verifyAttempt(row, attempt);
}

const chanceOf = ({ result, decision }) => (result?.outcome === 'ok' ? eligible(decision)?.opportunity : null);

// The steps these entries are about, and what those point at.
async function gather(next, id, events) {
  const actions = await rowsBy(next, 'life_actions', { key: 'action_id', values: events.map(({ data }) => data.action_id), where: { resident_id: id } });
  const rows = [...actions.values()];
  const [memories, replied, taken] = await Promise.all([
    rowsById(next, 'memory_versions', rows.map(({ decision }) => decision.memory_version)),
    rowsById(next, 'life_actions', rows.map(({ reply_to: other }) => other), ['id', 'resident_id', 'published', 'decision']),
    rowsBy(next, 'life_actions', { key: 'opportunity', values: rows.map(chanceOf), where: { resident_id: id }, columns: ['opportunity', 'seq'] }),
  ]);
  return { actions, taken, index: { memories, actions: replied } };
}

// The audit trail is ordered by sequence, never by timestamps. Configuration changes,
// wake-ups and handoffs may happen between reservation, attempts and final confirmation.
async function follow(life, line, events, { actions, taken, index }) {
  const { state } = line;
  for (const event of events) {
    const { kind, data, at, actor, world_id: log } = event;
    valid(log === AEON_LOG && data.run_id === life.run_id);
    const row = actions.get(data.action_id);
    if (kind === 'life_configured') checkSettings(state, data);
    else if (kind === 'life_taken') {
      valid(data.generation === state.generation + 1 && data.revision === state.revision);
      Object.assign(state, { generation: data.generation, last_claim_at: at });
    } else {
      valid(data.generation === state.generation);
      if (kind === 'life_prepared') line.attempt = await checkPrepared(state, row, event, index);
      else if (kind === 'life_rechecked') {
        valid(data.revision === state.revision && data.action_id === state.pending_id && data.attempts === line.attempt.attempts + 1);
        line.attempt = { attempts: data.attempts, last_attempt_at: at, author: actor.id, generation: data.generation };
      } else if (kind === 'life_committed') {
        await finishStep(state, row, event, line.attempt, taken);
        line.taught += row.receipt.lesson ? 1 : 0;
      } else valid(kind === 'life_yielded' && state.revision === data.revision);
    }
  }
}

async function checkOutcome(next, life, { state, attempt }) {
  const { resident_id: id } = life;
  const [person, steps, pending] = await Promise.all([
    next.get('residents', { id }), next.count('life_actions', { resident_id: id }), state.pending_id && next.get('life_actions', { resident_id: id, action_id: state.pending_id }),
  ]);
  if (state.pending_id) checkUnfinished(pending, attempt);
  if (person.status === 'retired') state.enabled = false;
  valid(life.granted === life.remaining + steps);
  for (const [field, expected] of Object.entries(state)) valid(sameValue(expected, life[field]));
}

// ---- What they learnt on the way ----

function verifyReview(lesson, review, memories) {
  if (!review) {
    valid(lesson.status === 'pending' && !lesson.version_id && !lesson.reviewed_at && !lesson.final_text && !lesson.note);
    return;
  }
  valid(review.at === lesson.reviewed_at && review.data.resident_id === lesson.resident_id);
  if (review.kind === 'lesson_rejected') {
    valid(lesson.status === 'rejected' && !lesson.version_id && !lesson.final_text && lesson.note === review.data.note);
    return;
  }
  valid(lesson.status === 'approved' && lesson.version_id === review.data.memory_version);
  const version = memories.get(lesson.version_id);
  valid(version.reason === 'lesson' && version.note === lesson.note && version.created_at === review.at);
  const item = version.items.find(({ id }) => id === lesson.id); // Several can come in with one version.
  valid(item.text === lesson.final_text && sameValue(item.source, lesson.source));
  valid(item.kind === lesson.kind && item.importance === lesson.importance);
}

// Every proposal and every decision about somebody's lessons. Of several decisions the last one counts.
async function lessonEntries(next, id) {
  const events = await next.list('events', { where: { about: id, kind: { in: LESSON_KINDS } }, order: 'seq', columns: ['kind', 'data', 'at'] });
  const proposed = events.filter(({ kind, data }) => kind === 'lesson_proposed' && data.via === 'life');
  const reviewed = events.filter(({ kind }) => kind !== 'lesson_proposed');
  return {
    proposals: new Map(proposed.map(({ data }) => [data.lesson_id, data.proposal_hash])),
    reviews: new Map(reviewed.map((event) => [event.data.lesson_id, event])),
  };
}

async function checkLessons(next, id, lessons, memo) {
  if (!memo.has(id)) memo.set(id, await lessonEntries(next, id));
  const { proposals, reviews } = memo.get(id);
  const columns = ['action_id', 'seq', 'author', 'committed_at', 'receipt'];
  if (lessons.some(({ source }) => source.ops)) columns.push('resident_id', 'decision', 'result');
  const [actions, memories] = await Promise.all([
    rowsBy(next, 'life_actions', { key: 'action_id', values: lessons.map(({ source }) => source.action_id), where: { resident_id: id }, columns }),
    rowsById(next, 'memory_versions', lessons.map(({ version_id: version }) => version)),
  ]);
  for (const lesson of lessons) {
    const row = actions.get(lesson.source.action_id);
    const original = row.receipt.lesson;
    valid(original.id === lesson.id && lesson.source.step === (row.seq + 1) / 2 && lesson.proposed_by === row.author);
    valid(lesson.created_at === row.committed_at && proposals.get(lesson.id) === await proposalHash(lesson));
    valid(original.status === 'pending' || original.status === lesson.status);
    if (lesson.source.ops) valid(verifyLedgerEvidence(row, lesson));
    verifyReview(lesson, reviews.get(lesson.id), memories);
  }
}

// ---- The step ----

const startLine = () => ({ seq: 0, attempt: null, taught: 0, state: { ...emptyHistory(), remaining: 0, granted: 0, last_claim_at: null, generation: 0 } });

// A copy starts at step zero. Only inherited choices and interests can come from the
// first entry. All activity, connections and granted steps must still be replayed.
const beforeStart = (n) => Number.isSafeInteger(n) && n <= 0;
const isSource = (id) => isText(id) && Boolean(material(id));
const isGoal = hasFields({ text: isText, started: beforeStart, target: (id) => id === null || isSource(id) });
const isGrowth = hasFields({
  interests: isListOf(hasFields({ name: isText, sources: isListOf(isSource), count: natural, step: beforeStart })),
  recent: isListOf(isSource), contacts: (items) => Array.isArray(items) && items.length === 0,
  goal: (goal) => goal === null || isGoal(goal), history: isListOf((old) => isGoal(old) && beforeStart(old.ended)),
});
const isPreferenceStats = hasFields({
  context: isOneOf('normal', 'last'), support: natural, counter: natural,
  score: (value) => Number.isFinite(value) && value >= 0 && value <= 1,
});
const isPreference = (item) => isPreferenceStats(item) && (item.latest === undefined ? item.revision === undefined
  : isOneOf('reference', 'field')(item.latest) && natural(item.revision));

function inherit(state, id, initial) {
  valid(id.startsWith('res_copy_'));
  const { preferences, open_question, web_question, next_options, last } = initial;
  valid(isListOf(isPreference)(preferences) && isListOf(isSource)(next_options));
  valid(isText(open_question) && isText(web_question));
  valid(last === null || (Object.keys(last).length === 1 && isGrowth(last.growth)));
  Object.assign(state, { preferences, open_question, web_question, next_options, last });
}

async function goThroughLine({ next, tally, most }, life, line) {
  const { resident_id: id } = life;
  const limit = Math.min(EVENTS, most);
  const events = await next.list('events', { where: { about: id, kind: { in: LIFE_KINDS }, seq: { gt: line.seq } }, order: 'seq', limit });
  if (!line.seq) {
    valid(events[0].kind === 'life_configured' && events[0].at === life.created_at);
    const initial = events[0].data.initial;
    if (initial) inherit(line.state, id, initial);
  }
  await follow(life, line, events, await gather(next, id, events));
  tally.steps -= events.length;
  if (events.length === limit) return { rows: limit, at: { line: { ...line, seq: events.at(-1).seq } } };
  await checkOutcome(next, life, line);
  return { rows: events.length, at: { lessons: 0, taught: line.taught } };
}

async function goThroughLessons({ next, tally, memo, most }, { resident_id: id }, { lessons: after, taught }) {
  const limit = Math.min(LESSONS, most);
  const page = await next.list('lessons', { where: { resident_id: id, rowid: { gt: after } }, columns: ['rowid', ...Object.keys(TABLES.lessons)], limit });
  const own = page.filter(isFromLife);
  if (own.length) await checkLessons(next, id, own, memo);
  tally.lessons -= own.length;
  if (page.length === limit) return { rows: page.length, at: { lessons: page.at(-1).rowid, taught: taught - own.length } };
  valid(taught === own.length);
  return { rows: page.length, at: null };
}

// at: { after: the row of the life before this one, line or lessons: how far it has come with this one }
export async function checkLives(step) {
  const { next, tally } = step;
  const { after = 0, ...place } = step.at ?? {};
  const [life] = await next.list('lives', { where: { rowid: { gt: after } }, columns: ['rowid', ...Object.keys(TABLES.lives)], limit: 1 });
  if (!life) {
    valid(tally.steps === 0 && tally.lessons === 0);
    return { at: null, rows: 0 };
  }
  const done = 'lessons' in place ? await goThroughLessons(step, life, place) : await goThroughLine(step, life, place.line ?? startLine());
  return { rows: done.rows, at: done.at ? { after, ...done.at } : { after: life.rowid } };
}
