// Admin controls and bounded read models. Loading a page never creates an activity or refreshes a lease.
import { eligible, sources, titleOf, updatePreferences } from './district.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { growthOf } from './growth.mjs';
import { helpersAmong, helpersForLife, lifeKeys } from './helpers.mjs';
import { ORIGINALS, pinLoaded, rememberOrigin, requireOriginal } from './identity.mjs';
import { onlyFields, readFlag, readInteger, readList } from './input.mjs';
import { emptyHistory } from './life-history.mjs';
import { visibleLives } from './life-hold.mjs';
import { BY_HAND } from './life-scope.mjs';
import { quoteFilter, withheldQuotes } from './life-memory.mjs';
import { districtBoard } from './life-board.mjs';
import { rowsById } from './lookup.mjs';
import { districtLimit, takesSlot } from './parallelism.mjs';
import { newId } from './random.mjs';
import { ADMIN, readAeonState } from './settings.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

export const invalidLife = (field, zh, en) => { throw new AeonError('invalid_input', { field, zh, en }); };
export const free = { owner: null, lease_until: null, session: null };

// Exact addresses, no credentials, query or fragment. AEON never resolves or fetches a URL.
// The external reader is additionally responsible for checking public DNS, redirects and access.
export function webAddress(value) {
  const refuse = () => invalidLife('web_sources', '只收 https 開頭、不用登入就能打開的公開網址，後面不要帶問號或井號。', 'must be a public HTTPS URL without credentials, query or fragment');
  if (typeof value !== 'string' || value.length > 500 || /[?#\\@\s]/u.test(value) || !URL.canParse(value)) refuse();
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.port || !/^[a-z\d.-]+\.[a-z]{2,}$/i.test(url.hostname)
      || /\.(local|localhost|localdomain|internal|lan|home|arpa|onion|test|invalid|example)$/i.test(url.hostname)) refuse();
  return url.href;
}

// The name of the run comes from the resident, who has only one. It decides the order in which things are shown, so what
// was seen before anything was written down is what the record says later.
export function createLife(tx, id) {
  return {
    resident_id: id, run_id: `life_${id.split('_').at(-1)}`, enabled: false, social: false, web_sources: [],
    generation: 0, granted: 0, remaining: 0, ...free, ...emptyHistory(), last_claim_at: null, created_at: tx.at,
  };
}

export function saveLife(tx, life, changes) {
  const patch = { ...changes, stamp: newId(tx.ctx, 'edit') };
  const row = { ...life, ...patch };
  if (life.stamp) tx.update('lives', { resident_id: life.resident_id, stamp: life.stamp }, patch);
  else tx.insert('lives', row);
  return row;
}

async function configureOne(tx, id, input, batch) {
  requireOriginal(id);
  const person = pinLoaded(tx, batch.people.get(id));
  const origin_hash = batch.originals.has(id) ? undefined : await rememberOrigin(tx, person);
  const life = batch.lives.get(id) ?? createLife(tx, id);
  const grant = batch.steps === undefined ? batch.grant : Math.max(0, batch.steps - life.remaining);
  const pages = readList(input, 'web_sources', { max: 16, fallback: life.web_sources }).map(webAddress);
  const settings = {
    continuous: Number(readFlag(input, 'continuous', Boolean(life.continuous))),
    enabled: readFlag(input, 'enabled', life.enabled), social: readFlag(input, 'social', life.social),
    web_sources: [...new Set(pages)], granted: life.granted + grant, remaining: life.remaining + grant,
    wake_at: readFlag(input, 'wake') ? null : life.wake_at,
  };
  const keep = life.owner === BY_HAND.id && life.lease_until > tx.at;
  saveLife(tx, life, keep ? settings : { ...settings, ...free });
  tx.event(AEON_LOG, { kind: 'life_configured', actor: ADMIN, data: { resident_id: id, run_id: life.run_id, origin_hash, ...settings, grant, via: batch.via } });
}

export function readResidents(input) {
  const ids = readList(input, 'residents', { min: 1, max: 200 });
  if (!ids.every((id) => typeof id === 'string') || new Set(ids).size !== ids.length) invalidLife('residents', '請選擇不同的居民。', 'must be unique resident ids');
  return ids;
}

// Letting somebody begin, the one way every page and every connection does it: at once, with so many steps, and it is over
// when they are used up. Whoever was stopped with more left keeps those. Nobody begins without a limit.
export const beginWith = (tx, ids, steps) => configureSelection(tx, ids, { enabled: true, continuous: false, wake: true }, { steps });
export const readSteps = (input) => readInteger(input, 'steps', { min: 1, max: 10000 });

async function beginLife(ctx, input) {
  onlyFields(input, ['residents', 'steps']);
  const [ids, steps] = [readResidents(input), readSteps(input)];
  await transact(ctx, (tx) => beginWith(tx, ids, steps));
  return { configured: ids.length, steps };
}

export async function configureLife(ctx, input) {
  if (input.steps !== undefined) return beginLife(ctx, input);
  onlyFields(input, ['residents', 'enabled', 'web_sources', 'social', 'grant', 'wake', 'exclusive', 'continuous']);
  const ids = readResidents(input);
  const grant = readInteger(input, 'grant', { min: 0, max: 10000, fallback: 0 });
  return transact(ctx, async (tx) => {
    if (readFlag(input, 'exclusive')) {
      if (input.enabled !== true) invalidLife('exclusive', '要先讓選到的居民可以活動。', 'requires enabled');
      const current = await tx.store.list('lives', { where: { enabled: true }, columns: ['resident_id'] });
      tx.require('lives', { enabled: true }, current.length);
      const others = current.filter(({ resident_id }) => !ids.includes(resident_id)).map(({ resident_id }) => resident_id);
      if (others.length) await configureSelection(tx, others, { enabled: false });
    }
    await configureSelection(tx, ids, input, { grant });
    return { configured: ids.length, grant };
  });
}

// grant: steps on top of those they have. steps: as many as it takes to have so many. via: who did it, if not the administrator.
export async function configureSelection(tx, ids, input, { grant = 0, steps, via } = {}) {
    const where = { resident_id: { in: ids } };
    const [residents, lives, origins] = await Promise.all([
      tx.store.list('residents', { where: { id: { in: ids } } }),
      tx.store.list('lives', { where }), tx.store.list('origins', { where, columns: ['resident_id'] }),
    ]);
    const batch = {
      people: new Map(residents.map((r) => [r.id, r])), lives: new Map(lives.map((r) => [r.resident_id, r])),
      originals: new Set(origins.map((r) => r.resident_id)), grant, steps, via,
    };
    for (const id of ids) await configureOne(tx, id, input, batch);
}

// Whether a connected AI can go on with this resident without being given anything. Whoever is with an AI now is not
// disturbed, even on the last step.
export const canGoOn = (life, at) => life.enabled && (Boolean(life.continuous) || life.remaining > 0 || (life.owner !== BY_HAND.id && life.lease_until > at));

export function lifeStatus(life, at, paused = false) {
  if (!life?.enabled) return 'closed';
  if (paused) return 'paused';
  if (life.wake_at > at) return 'resting';
  if (life.owner && life.lease_until > at) return 'busy';
  if (life.pending_id) return 'unconfirmed';
  if (!life.remaining && !life.continuous) return 'budget_end';
  return 'ready';
}

export function summary(person, life, at, paused) {
  const state = lifeStatus(life?.session?.exploration ? { ...life, enabled: true } : life, at, paused);
  const row = { resident_id: person.id, name: person.name, color: person.color, demo: person.demo, status: state };
  if (!life) return { ...row, enabled: false, remaining: 0, completed: 0, revision: 0, preferences: [], web_sources: [], next_options: [] };
  const { owner, stamp, session, ...rest } = life;
  if (rest.last?.growth) {
    const { growth, ...latest } = rest.last;
    rest.last = latest.action_id ? latest : null; // Inherited interests are not an activity here.
    rest.interest = growth.interests[0]?.name ?? null;
    rest.goal = growth.goal;
  }
  return {
    ...row, ...rest, continuous: Boolean(life.continuous), next_sources: sources(life.next_options),
    connection: state === 'busy' ? { ...(owner === BY_HAND.id && { via: 'paste' }), client: session.client, model: session.model, capabilities: session.capabilities } : null,
    lease_until: state === 'busy' ? life.lease_until : null,
  };
}

export async function lifeOverview(ctx) {
  const at = isoTime(ctx.now());
  const [people, lives, state, parallelism, keys] = await Promise.all([
    ctx.store.list('residents', { where: { id: ORIGINALS, status: 'active' }, columns: ['id', 'name', 'color', 'demo'] }),
    visibleLives(ctx.store, at), readAeonState(ctx.store), districtLimit(ctx.store), lifeKeys(ctx),
  ]);
  const byId = new Map(lives.map((life) => [life.resident_id, life]));
  const residents = people.map((person) => summary(person, byId.get(person.id), at, state.paused));
  residents.sort((a, b) => (b.last_active_at ?? '').localeCompare(a.last_active_at ?? ''));
  const waiting = people.map(({ id }) => ({ id, life: byId.get(id) }));
  const isFull = lives.filter((life) => takesSlot(life, at)).length >= parallelism;
  const helpers = people.length ? await helpersAmong(ctx, keys, waiting, { lives, isFull }) : null;
  return { residents, paused: state.paused, parallelism, helpers };
}

function evidenceOf(row, allowedPages) {
  const { result, action_id, committed_at, decision } = row;
  const observed = result.verification === 'offline' ? result.observed : null;
  const title = result.verification === 'offline' ? titleOf(decision.source) : null;
  const source = decision.kind !== 'web' || allowedPages.includes(result.source) ? result.source : null;
  return { action_id, at: committed_at, kind: decision.kind, source, title, observed, verification: result.verification, outcome: result.outcome };
}

// Preserve up to two former threads after a change of subject. Only confirmed
// district choices may supply these hints. Explicitly closing a question cuts
// off the earlier chain without changing the administrator's historical record.
function earlierQuestions(life, rows, withheld) {
  const hints = new Map();
  if (!life.open_question || rows.length < 2) return hints;
  const seen = new Set([life.open_question]);
  for (const { result, decision, action_id } of rows) {
    const question = result.open_question;
    if (question === '') break;
    if (result.verification !== 'offline' || !question || question === decision.open_question || seen.has(question) || withheld(question)) continue;
    hints.set(action_id, { earlier_question: question });
    seen.add(question);
    if (hints.size === 2) break;
  }
  return hints;
}

export async function recentLife(store, life, allowedPages = []) {
  if (!life?.revision) return [];
  const rows = await store.list('life_actions', {
    where: { resident_id: life.resident_id, seq: { lte: life.revision } }, order: '-seq', limit: 7,
  });
  const saved = rows.filter((row) => row.receipt).slice(0, 6);
  const withheld = life.open_question && saved.length > 1 ? await withheldQuotes(store, life.resident_id) : null;
  const hints = earlierQuestions(life, saved, withheld);
  return saved.map((row) => ({ ...evidenceOf(row, allowedPages), ...hints.get(row.action_id) }));
}

// A world takes one sample per person. Keep each resident's evidence and withheld
// lessons separate, even when two residents asked exactly the same question.
export async function recentLives(store, lives) {
  const active = lives.filter((row) => row.revision);
  if (!active.length) return new Map();
  const where = { resident_id: { in: active.map((row) => row.resident_id) } };
  const [rows, hidden] = await Promise.all([
    store.list('life_actions', { where, order: '-seq', per: 'resident_id', limit: 7,
      columns: ['resident_id', 'seq', 'result', 'action_id', 'committed_at', 'decision'] }),
    store.list('lessons', { where: { ...where, status: { ne: 'approved' } }, columns: ['resident_id', 'text'] }),
  ]);
  const actions = Map.groupBy(rows, (row) => row.resident_id);
  const lessons = Map.groupBy(hidden, (row) => row.resident_id);
  return new Map(active.map((life) => {
    const id = life.resident_id;
    const saved = (actions.get(id) ?? []).filter((row) => row.committed_at && row.seq <= life.revision).slice(0, 6);
    const hints = earlierQuestions(life, saved, quoteFilter(lessons.get(id) ?? []));
    return [id, saved.map((row) => ({ ...evidenceOf(row, []), ...hints.get(row.action_id) }))];
  }));
}

// Which version of the memory a decision was made with, and what of it the AI got to read.
async function memoriesOf(store, actions) {
  const versions = await rowsById(store, 'memory_versions', actions.map(({ decision }) => decision.memory_version), ['id', 'seq', 'items']);
  return ({ memory_version: id, memory_items: chosen }) => {
    const version = versions.get(id);
    if (!version) return null;
    const { seq, items } = version;
    return { number: seq, items: items.length, brought: chosen.map((item) => items.find((entry) => entry.id === item)?.text).filter(Boolean) };
  };
}

function forAdmin({ author, payload_hash, ...action }) {
  const { source, notices, kind, preferences } = action.decision;
  const chosen = notices.find((n) => n.available.includes(source));
  const evidence = action.preference && eligible(action.decision);
  const change = evidence ? {
    before: preferences.find((pref) => pref.context === evidence.context) ?? null,
    after: updatePreferences(preferences, evidence, action.receipt.revision).at(-1),
  } : null;
  return { ...action, step: (action.seq + 1) / 2, change, title: kind === 'web' ? source : titleOf(source), alternatives: chosen?.titles ?? [] };
}

export async function lifeDetail(ctx, id, { before, preference, step, limit = 30 } = {}) {
  requireOriginal(id);
  const { store } = ctx;
  const person = mustFind(await store.get('residents', { id }), 'resident');
  const match = { resident_id: id };
  const at = isoTime(ctx.now());
  const [life] = await visibleLives(store, at, { where: match });
  const range = before ? { seq: { lte: before - 1 } } : {};
  const where = step ? { ...match, seq: step * 2 - 1 } : { ...match, ...range, ...(preference ? { preference } : {}) };
  const [rows, state, origin] = await Promise.all([
    store.list('life_actions', { where, order: '-seq', limit: limit + 1 }), readAeonState(store), store.get('origins', match),
  ]);
  const memoryOf = await memoriesOf(store, rows.slice(0, limit));
  const actions = rows.slice(0, limit).map((row) => ({ ...forAdmin(row), memory: memoryOf(row.decision) }));
  return { life: summary(person, life, at, state.paused), growth: await growthOf(store, life, { observe: true }), origin, actions,
    next_before: rows.length > limit ? actions.at(-1).seq : null, board: life ? await districtBoard(store, life) : [], helpers: await helpersForLife(ctx, { id, life }) };
}
