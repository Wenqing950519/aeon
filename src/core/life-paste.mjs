// One step of daily life by way of any chat AI: a person carries two texts there and two answers back. AEON keeps where
// the visit stands, so the person can close the page at any point and go on later, even in another chat.
import { material, titleOf } from './district.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { findAnswer } from './find-answer.mjs';
import { pinPerson, requireOriginal } from './identity.mjs';
import { isObject, onlyFields, readFlag, readInteger, readText, refuseGarbled } from './input.mjs';
import { lifeLook, lifeNext, lifeYield } from './life-access.mjs';
import { isOnBoard } from './life-board.mjs';
import { lifeCommit } from './life-commit.mjs';
import { CHAT_CLIENT as CLIENT, dropPrompt, holdPrompt } from './life-hold.mjs';
import { lifePrepare, progressText, restOf } from './life-prepare.mjs';
import { BY_HAND } from './life-scope.mjs';
import { configureSelection } from './life-state.mjs';
import { CHOSEN, choiceText, nameText, postCode, reviewText, whoseText } from './life-words.mjs';
import { newId } from './random.mjs';
import { requireAeonActive } from './settings.mjs';
import { transact } from './tx.mjs';

const MAX_ANSWER = 20_000;
const REVIEW = ['open_question', 'goal', 'lesson', 'publish'];
const DONE = { choice: '選好', review: '存好' };

const at = ({ resident_id, run_id, generation, revision }) => ({ resident_id, run_id, generation, base_revision: revision, client: CLIENT });
const stepOf = (revision) => Math.floor(revision / 2) + 1;
const chosenFrom = ({ kind, source, intent, reason }) => ({ kind, title: CHOSEN[kind](titleOf(source)), intent, reason });
const stepBy = (ctx, id, where) => ctx.store.get('life_actions', { resident_id: id, ...where });
const lifeOf = (ctx, id) => ctx.store.get('lives', { resident_id: id });
const refuse = (code, details) => { throw new AeonError(code, details); };
const stale = () => refuse('life_stale');

// Answers with a reason when nobody can choose for this resident right now.
function standing(ctx, id, wake) {
  return transact(ctx, async (tx) => {
    await requireAeonActive(tx);
    await pinPerson(tx, id);
    const life = await tx.store.get('lives', { resident_id: id });
    if (life?.owner && life.owner !== BY_HAND.id && life.lease_until > tx.at) return { stage: 'busy', until: life.lease_until, client: life.session.client };
    if (life?.wake_at > tx.at) {
      if (!wake) return { stage: 'resting', until: life.wake_at };
      await configureSelection(tx, [id], { wake: true });
    }
    if (life?.pending_id) return { preview: false };
    if (!(life?.lease_until > tx.at)) await holdPrompt(tx, id, life);
    return { preview: true };
  });
}

// The place of this resident as a person holds it: the same visit again, or a new one.
async function visit(ctx, id) {
  const life = await lifeOf(ctx, id);
  const request = life.owner === BY_HAND.id ? life.session.request_id : newId(ctx, 'visit');
  return lifeNext(ctx, BY_HAND, { request_id: request, max_steps: 1, resident_id: id, capabilities: ['offline'], client: CLIENT });
}

// Where things stand, with the text to carry when there is one: it is written knowing its own name.
const describeStage = ({ you, revision }, more) => ({ step: stepOf(revision), revision, name: you.name, ...more });

async function ask(ctx, id, preview = false) {
  const packet = preview ? await lifeLook(ctx, id) : await visit(ctx, id);
  if (packet.status !== 'ok') return { stage: 'busy', until: packet.until ?? null, client: null };
  const { pending } = packet;
  const named = nameText(packet.you, stepOf(packet.revision), pending ? 'review' : 'choice');
  if (!pending) return describeStage(packet, { stage: 'choose', prompt: choiceText(packet, named) });
  if (!pending.can_resume) return describeStage(packet, { stage: 'stuck' });
  await lifePrepare(ctx, BY_HAND, { ...at(packet), action_id: pending.action_id, resume: true });
  const { decision, attempts } = await stepBy(ctx, id, { action_id: pending.action_id });
  const doc = decision.kind === 'read' ? material(decision.source) : null;
  const prompt = reviewText(packet, { named, decision, material: doc, mayAim: Boolean(doc) && attempts === 1, mayShare: Boolean(doc) && packet.social });
  return describeStage(packet, { stage: 'review', chosen: chosenFrom(decision), seen: doc?.text ?? null, prompt });
}

export async function lifePrompt(ctx, id, input) {
  onlyFields(input, ['wake']);
  requireOriginal(id);
  const place = await standing(ctx, id, readFlag(input, 'wake'));
  return place.stage ? place : ask(ctx, id, place.preview);
}

const closely = (name) => name.normalize('NFKC').replace(/\s/gu, '');

// Several texts and answers go back and forth, so an older one is easily copied. An answer says in `for` which text it
// belongs to. One that names no text is taken as it is.
function checkName(answer, { name }, wanted) {
  const named = typeof answer.for === 'string' ? answer.for.trim() : '';
  const whose = whoseText(named);
  if (!whose || closely(named) === closely(wanted)) return;
  refuse('answer_elsewhere', closely(whose) === closely(name) ? {} : { whose, name });
}

// kind: choice or review. revision: that of the text the answer came for.
function readAnswer(text, kind, { you, revision }) {
  const { answer, problem } = findAnswer(text, kind);
  if (problem) refuse(problem);
  if (!answer) {
    refuseGarbled({ text });
    refuse('no_answer_found');
  }
  checkName(answer, you, nameText(you, stepOf(revision), kind));
  return answer;
}

const wrong = (field, zh, en) => refuse('invalid_input', { field, zh, en });
// An AI breaks its lines where it likes. Here every answer is one line.
const oneLine = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value);

// The short name of what can be read, or its title: people and AIs mix them up.
function readSource(choice, offered) {
  const wanted = oneLine(choice.source);
  const known = offered.find(({ id, title }) => id === wanted || title === wanted);
  if (!known) wrong('source', '不在清單裡。請 AI 從清單裡重新選一份資料，再貼一次。', 'must be one of the listed sources');
  return known.id;
}

// The board moves on while the AI is thinking, so a post goes by its code and never by its place in the list.
function readPost(post, board) {
  const code = post.toLowerCase().replace(/[^a-z0-9]/g, '');
  const found = board.filter((item) => postCode(item) === code);
  return found.length === 1 ? found[0] : refuse('post_gone');
}

const CHOICES = ['read', 'reflect', 'rest'];
function readChoice(packet, text) {
  const choice = readAnswer(text, 'choice', packet);
  const { kind } = choice;
  if (!CHOICES.includes(kind)) wrong('kind', '看不出選了哪一件事。請 AI 照「回答的樣子」重新回答，再貼一次。', 'must be read, reflect or rest');
  const said = { intent: oneLine(choice.intent), reason: oneLine(choice.reason) };
  const decided = { kind, intent: progressText(said, 'intent'), reason: progressText(said, 'reason') };
  refuseGarbled(decided);
  if (kind === 'rest') return { ...decided, minutes: restOf(choice) };
  if (kind === 'reflect') return decided;
  const followed = closely(String(choice.post ?? ''));
  if (followed) {
    const post = readPost(followed, packet.board);
    return { ...decided, source: readSource(choice, post.next_sources), reply_to: post.id };
  }
  const offered = packet.notices.flatMap(({ available, titles }) => available.map((id, index) => ({ id, title: titles[index] })));
  return { ...decided, source: readSource(choice, [...offered, ...packet.next_sources]) };
}

function isSameChoice({ decision }, { kind, intent, reason, source }) {
  const isSaid = decision.kind === kind && decision.intent === oneLine(intent) && decision.reason === oneLine(reason);
  return isSaid && (kind !== 'read' || [decision.source, titleOf(decision.source)].includes(oneLine(source)));
}

// A named review may repeat the earlier choice for context. Without that name, check the same text as the choice
// reader saw it: even a wrapped choice may have a lesson beside it. Leave the step open for the real review.
function checkReview(text, answer, wanted) {
  if (typeof answer.for === 'string' && closely(answer.for) === closely(wanted)) return;
  const { answer: choice } = findAnswer(text, 'choice');
  if (CHOICES.includes(choice?.kind) && Object.hasOwn(choice, 'intent') && Object.hasOwn(choice, 'reason')) refuse('answer_elsewhere', {});
  if (REVIEW.some((field) => Object.hasOwn(answer, field)) || !Object.keys(answer).length) return;
  refuse(Object.hasOwn(answer, 'intent') || Object.hasOwn(answer, 'reason') ? 'answer_elsewhere' : 'no_review_found', {});
}

// Only what this step may change. An AI that adds more did not break anything.
function readReview(row, text, { you, social }) {
  const answer = readAnswer(text, 'review', { you, revision: row.seq });
  checkReview(text, answer, nameText(you, stepOf(row.seq), 'review'));
  const { open_question: question, goal, lesson, publish } = answer;
  const isRead = row.decision.kind === 'read';
  const wording = isObject(lesson) ? lesson.text : lesson;
  const aim = isObject(goal) ? { ...goal, ...('text' in goal && { text: oneLine(goal.text) }) } : goal && { action: 'set', text: oneLine(goal) };
  const result = {
    ...(typeof question === 'string' && { open_question: oneLine(question) }),
    ...(aim && isRead && row.attempts === 1 && { goal: aim }),
    ...(wording && { lesson: { text: oneLine(wording) } }),
    ...(publish === true && isRead && social && { publish: true }),
  };
  refuseGarbled(result);
  return result;
}

function describeSaved({ seq, decision, result, receipt }, { wake_at }) {
  return {
    stage: 'saved', step: stepOf(seq), chosen: chosenFrom(decision), seen: result.observed, outcome: result.outcome,
    open_question: result.open_question || null, goal: result.goal ?? null, lesson: receipt.lesson, published: Boolean(result.published), wake_at,
  };
}

// The same result again brings the same receipt. Another one for a step that is saved already must not look as if it counted.
async function finish(ctx, place, result) {
  const { resident_id: id, action_id } = place;
  await lifeCommit(ctx, BY_HAND, { ...at(place), action_id, result })
    .catch((error) => { throw error.code === 'life_conflict' ? new AeonError('answer_too_late', { done: DONE.review }) : error; });
  return describeSaved(await stepBy(ctx, id, { action_id }), await lifeOf(ctx, id));
}

// A resident who never did anything gets a place to keep what comes now. Nobody else is let in by it.
const settle = (ctx, id) => transact(ctx, async (tx) => {
  await requireAeonActive(tx);
  if (!await tx.store.get('lives', { resident_id: id })) await configureSelection(tx, [id], {}, { via: BY_HAND.id });
});

// An answer that cannot be used is turned down before anything is taken or written down.
async function takeChoice(ctx, id, revision, text) {
  const packet = await lifeLook(ctx, id);
  const taken = await stepBy(ctx, id, { seq: revision + 1 });
  if (taken) {
    if (taken.author !== BY_HAND.id) stale();
    if (!isSameChoice(taken, readAnswer(text, 'choice', { you: packet.you, revision }))) refuse('answer_too_late', { done: DONE.choice });
    return taken.receipt ? describeSaved(taken, await lifeOf(ctx, id)) : ask(ctx, id);
  }
  if (packet.revision !== revision) stale();
  const choice = readChoice(packet, text);
  await settle(ctx, id);
  const place = await visit(ctx, id);
  if (place.status !== 'ok' || place.revision !== revision) stale();
  const prepared = await lifePrepare(ctx, BY_HAND, { ...at(place), action_id: newId(ctx, 'act'), ...choice });
  return choice.kind === 'rest' ? finish(ctx, prepared, {}) : ask(ctx, id);
}

function resultOf(row, { text, skip, give_up }, about) {
  if (give_up) return { outcome: 'unknown' };
  return skip ? {} : readReview(row, text, about);
}

async function takeReview(ctx, id, revision, input) {
  const you = mustFind(await ctx.store.get('residents', { id }), 'resident');
  const find = () => Promise.all([stepBy(ctx, id, { seq: revision }), lifeOf(ctx, id)]);
  let [row, life] = await find();
  if (!row) stale();
  // The page was closed in between, or slept in the background. Unless somebody else went on, so does this person.
  if (!row.receipt && (life.owner !== BY_HAND.id || row.generation !== life.generation)) {
    if ((await ask(ctx, id)).revision !== revision) stale();
    [row, life] = await find();
  }
  if (row.receipt && row.author !== BY_HAND.id) stale();
  if (row.receipt && input.text === null) return describeSaved(row, life);
  const place = { resident_id: id, run_id: life.run_id, generation: (row.receipt ? row : life).generation, revision, action_id: row.action_id };
  return finish(ctx, place, resultOf(row, input, { you, social: isOnBoard(life) }));
}

// revision says which of the two texts the answer belongs to: an even one asks for a choice, an odd one for a look back.
// An answer whose reply got lost comes in again, and the person is shown what came of it.
export async function lifePaste(ctx, id, input) {
  onlyFields(input, ['text', 'revision', 'skip', 'give_up']);
  requireOriginal(id);
  const revision = readInteger(input, 'revision', { min: 0, max: Number.MAX_SAFE_INTEGER });
  const skip = readFlag(input, 'skip');
  const give_up = readFlag(input, 'give_up');
  const text = skip || give_up ? null : readText(input, 'text', { max: MAX_ANSWER });
  if (revision % 2) return takeReview(ctx, id, revision, { text, skip, give_up });
  return text === null ? stale() : takeChoice(ctx, id, revision, text);
}

// The page was closed. Others may choose for this resident now; a step that was begun waits for whoever comes next.
export async function lifeLeave(ctx, id, input) {
  onlyFields(input, []);
  requireOriginal(id);
  const life = await ctx.store.get('lives', { resident_id: id });
  if (life?.owner === BY_HAND.id) await lifeYield(ctx, BY_HAND, at(life));
  else await transact(ctx, (tx) => dropPrompt(tx, id));
  return { left: true };
}
