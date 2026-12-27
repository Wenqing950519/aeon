// A single row per authorization. All changes use the same compare-and-set as the
// lease / reservation they accompany, including the first successful handoff.
import { readInstructions, saveInstructions } from './exploration-instructions.mjs';
import { explorationReport } from './exploration-report.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { releaseLife } from './identity.mjs';
import { onlyFields, readFlag, readInteger, readList, readOption, readText } from './input.mjs';
import { addKey, keepKeysOutOfContent, replaceSecret } from './keys.mjs';
import { configureSelection, lifeStatus } from './life-state.mjs';
import { ADMIN, readAeonState, SYSTEM } from './settings.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

const MINUTE = 60_000;
const PREFIX = 'explore:timed_';
const name = (id) => 'explore:' + id;
const match = (id) => ({ key: name(id) });
const query = { key: { gt: PREFIX, lte: PREFIX + '~' } };
const forLife = (id) => ({ owner: id });
const getRow = (store, id) => store.get('settings', match(id));
const timed = (id) => typeof id === 'string' && id.startsWith('timed_');

function write(tx, before, patch) {
  const value = { ...before, ...patch };
  tx.update('settings', { ...match(before.id), value: before }, { value });
  return value;
}

function started(value, now) {
  const duration = Math.min(value.minutes * MINUTE, Date.parse(value.expires_at) - now);
  const wrap = Math.min(duration / 10, 10 * MINUTE);
  return { started_at: isoTime(now), wrap_minutes: wrap / MINUTE, wrap_at: isoTime(now + duration - wrap), ends_at: isoTime(now + duration) };
}

function statusOf(value, at) {
  if (value.ended_at || value.expires_at <= at || (value.ends_at && value.ends_at <= at)) return 'ended';
  if (!value.started_at) return 'waiting';
  return isSpent(value) || value.wrap_at <= at ? 'wrapping' : 'active';
}

function permissions(value) {
  return Object.fromEntries(['offline', 'fixed', 'search', 'compute', 'social'].map((tool) =>
    [tool, { allowed: tool === 'offline' || Boolean(value[tool]), connected: false, used: 0 }]));
}

function increment(value, kind, count, connected) {
  const state = value.capabilities ?? permissions(value);
  const current = state[kind];
  return { ...state, [kind]: { ...current, used: current.used + count, connected: current.connected || connected } };
}

// The request record is unique, so an in-flight retry cannot increase usage.
// A successful cached read still counts as a choice, but proves no connectivity.
export function countSearch(tx, value, evidence) {
  const count = Number(evidence.status === 'pending');
  const connected = evidence.status === 'ok' && !evidence.cache;
  if (count || (connected && !value.capabilities?.search.connected)) {
    write(tx, value, { capabilities: increment(value, 'search', count, connected) });
  }
}

export function countCompletion(tx, value, decision, result) {
  if (!value || decision.origin?.exploration !== value.id || decision.kind === 'web') return;
  const action = decision.tool?.action;
  if (action === 'search' || action === 'open') return;
  const kind = !action || action === 'index' || action === 'note' ? 'offline' : action === 'compute' ? 'compute' : 'social';
  if (kind !== 'offline' && !result.discovery) return;
  const connected = kind === 'offline' || result.discovery.status === 'ok';
  write(tx, value, { capabilities: increment(value, kind, 1, connected) });
}

function publicSession(value, at, paused) {
  const { initial_people, participant_ids, cutoff_seq, grants, ...session } = value;
  const status = statusOf(value, at);
  const remaining = status === 'ended' ? 0 : Date.parse(session.ends_at ?? started(value, Date.parse(at)).ends_at) - Date.parse(at);
  const capabilities = value.capabilities ?? permissions(value);
  return { ...session, capabilities, status, paused, participant_count: participant_ids.length, server_now: at, remaining_seconds: Math.ceil(remaining / 1000) };
}

async function initialPeople(tx, ids, grant) {
  const where = { resident_id: { in: ids } };
  const [people, lives] = await Promise.all([
    tx.store.list('residents', { where: { id: { in: ids } }, columns: ['id', 'name'] }),
    tx.store.list('lives', { where }),
  ]);
  const names = new Map(people.map(({ id, name }) => [id, name]));
  const known = new Map(lives.map((life) => [life.resident_id, life]));
  const missing = ids.filter((id) => !known.has(id));
  if (grant && missing.length) {
    tx.require('lives', { resident_id: { in: missing } }, 0);
    await configureSelection(tx, missing, { enabled: false }, { via: 'exploration' });
  }
  return ids.map((resident_id) => {
    const life = known.get(resident_id);
    const { enabled = false, remaining = 0, continuous = 0, wake_at = null } = life ?? {};
    return { resident_id, name: names.get(resident_id), configured: Boolean(life), fixed: Boolean(life?.web_sources.length), social: Boolean(life?.social), status: lifeStatus(life, tx.at), enabled, remaining, continuous, wake_at };
  });
}

export async function createExploration(ctx, input) {
  onlyFields(input, ['resident_ids', 'minutes', 'step_limit', 'parallelism', 'grant', 'time_first', 'web_limit', 'search', 'search_scope', 'reading_hint', 'instructions', 'social', 'compute']);
  const resident_ids = readList(input, 'resident_ids', { min: 1, max: 200 });
  const minutes = readInteger(input, 'minutes', { min: 1, max: 1440 });
  const parallelism = readInteger(input, 'parallelism', { min: 1, max: 200, fallback: 1 });
  const time_first = readFlag(input, 'time_first');
  if (time_first && input.grant !== undefined) throw new AeonError('invalid_input', { field: 'grant',
    zh: '共用本場步數時，請留空每位加給。', en: 'omit grant when using time_first' });
  const web_limit = readInteger(input, 'web_limit', { min: 0, max: 10000, fallback: 0 });
  const search = readFlag(input, 'search');
  // Existing clients only ever granted access to Wikipedia. Broader search opt-in is per visit.
  const search_scope = readOption(input, 'search_scope', search ? ['wiki', 'web'] : ['wiki'], 'wiki');
  const reading_hint = readText(input, 'reading_hint', { max: 240, fallback: '' });
  keepKeysOutOfContent(reading_hint);
  const instructions = readInstructions(input, resident_ids, reading_hint);
  const instruction_count = Object.keys(instructions).length;
  const social = readFlag(input, 'social');
  const compute = readFlag(input, 'compute');
  if (search && !web_limit) throw new AeonError('invalid_input', { field: 'web_limit', zh: '開放搜尋時，請至少給一次查詢。', en: 'must be positive when search is enabled' });
  const step_limit = readInteger(input, 'step_limit', { min: 1, max: 10000, fallback: time_first ? 1000 : 100 });
  const grant = time_first ? step_limit : readInteger(input, 'grant', { min: 0, max: 10000, fallback: 0 });
  return transact(ctx, async (tx) => {
    const scope = { type: web_limit ? 'life_web' : 'life', resident_ids };
    const { key, code } = await addKey(tx, { label: '限時探索 · ' + minutes + ' 分鐘', scope, step_limit }, null, 'timed');
    const { id, created_at, expires_at, code_until } = key;
    const initial_people = await initialPeople(tx, resident_ids, grant);
    const fixed = web_limit > 0 && initial_people.some((person) => person.fixed);
    const funded = time_first ? step_limit : initial_people.reduce((sum, life) => sum + grant + (life.enabled ? life.continuous ? step_limit : life.remaining : 0), 0);
    const value = {
      id, instruction_count, time_first, funded, resident_ids, minutes, wrap_minutes: Math.min(minutes / 10, 10), step_limit, steps_used: 0,
      parallelism, fixed, search, search_scope, reading_hint, social, compute, grant, grant_used: 0, grants: {}, web_limit, web_used: 0, initial_people, participant_ids: [],
      created_at, expires_at, code_until, started_at: null, wrap_at: null, ends_at: null, ended_at: null,
      settled_at: null, reason: null, last_seen: null,
    };
    value.capabilities = permissions(value);
    tx.insert('settings', { key: name(id), value });
    saveInstructions(tx, id, instructions);
    tx.event(AEON_LOG, { kind: 'exploration_created', actor: ADMIN, data: { key_id: id, minutes, time_first, grant, web_limit, parallelism, search, search_scope, social, compute } });
    return { session: { ...publicSession(value, tx.at, (await readAeonState(tx.store)).paused), instructions }, code };
  });
}

// When the last reservation consumes the budget, a writer may still deliver it.
// Count only live positions: a disconnected writer cannot keep a session open.
async function hasPending(tx, id) {
  const where = { owner: id, lease_until: { gt: tx.at }, pending_id: { gt: '' } };
  if (await tx.store.count('lives', where)) return true;
  tx.require('lives', where, 0);
  return false;
}

async function finish(tx, before, reason, at, extra) {
  if (tx.explorationCutoff === undefined) {
    const [last] = await tx.store.list('events', { where: { world_id: AEON_LOG }, order: '-seq', columns: ['seq'], limit: 1 });
    tx.explorationCutoff = last?.seq ?? 0;
    tx.require('events', { world_id: AEON_LOG, seq: { gt: tx.explorationCutoff } }, 0);
  }
  tx.updateAny('keys', { id: before.id, expires_at: { gt: at } }, { expires_at: at });
  const value = write(tx, before, { ...extra, reason, ended_at: at, settled_at: tx.at, cutoff_seq: tx.explorationCutoff });
  releaseLife(tx, forLife(before.id));
  tx.event(AEON_LOG, { kind: 'exploration_ended', actor: SYSTEM, data: { key_id: before.id, reason, ended_at: at } });
  return value;
}

function terminal(value, key, at) {
  if (!key) return ['revoked', at];
  const due = value.ends_at ?? value.expires_at;
  if (key.revoked_at && key.revoked_at < due) return ['revoked', key.revoked_at];
  if (due > at) return null;
  if (!value.started_at) return ['never_started', due];
  return [value.reason ?? (due === value.expires_at ? 'expired' : 'deadline'), due];
}

function liveInfo(key, value) {
  return {
    last_seen: key?.last_seen ?? value.last_seen, code_until: key?.code_salt ? key.code_until : null,
    steps_used: key?.steps_used ?? value.steps_used,
  };
}

async function refresh(tx, id, action) {
  const row = timed(id) && await getRow(tx.store, id);
  if (!row) return null;
  let before = row.value;
  // Upgrade old local records once, then continue with the same deadline check.
  if (!before.capabilities) {
    const { capabilities } = await explorationReport(tx.ctx, before);
    before = write(tx, before, { capabilities });
  }
  if (before.ended_at) return before;
  const key = await tx.store.get('keys', { id });
  const info = liveInfo(key, before);
  const end = terminal(before, key, tx.at);
  if (end) return finish(tx, before, ...end, info);
  if (isSpent(before) && !await hasPending(tx, id)) return finish(tx, before, 'budget_end', tx.at, info);
  if (action === 'stop' || (action === 'wrap' && !before.started_at)) return finish(tx, before, 'stopped', tx.at, info);
  if (action === 'wrap' && before.wrap_at > tx.at) {
    const ends_at = isoTime(Math.min(Date.parse(before.ends_at), tx.now + before.wrap_minutes * MINUTE));
    tx.update('keys', { id, expires_at: key.expires_at }, { expires_at: ends_at });
    tx.event(AEON_LOG, { kind: 'exploration_wrapping', actor: ADMIN, data: { key_id: id, ends_at } });
    return write(tx, before, { ...info, reason: 'early_wrap', wrap_at: tx.at, ends_at });
  }
  return { ...before, ...info };
}

async function inspect(ctx, id, action) {
  const value = await transact(ctx, (tx) => refresh(tx, id, action));
  return value && publicSession(value, isoTime(ctx.now()), (await readAeonState(ctx.store)).paused);
}

export const sessionFor = (ctx, id) => inspect(ctx, id);
export async function controlExploration(ctx, id, action) {
  if (!['wrap', 'stop'].includes(action)) throw new AeonError('life_scope');
  return mustFind(await inspect(ctx, id, action), 'key');
}

export async function renewExploration(ctx, id) {
  const code = await transact(ctx, async (tx) => {
    if (!timed(id)) throw new AeonError('life_scope');
    const key = mustFind(await tx.store.get('keys', { id }), 'key');
    return (await replaceSecret(tx, key, true)).code;
  });
  return { session: await sessionFor(ctx, id), code };
}

// Read key metadata in bulk. Older completed sessions need neither key lookup
// nor replay. A scheduler also checks still-open sessions outside the UI page.
async function collectPage(tx, before, limit, listing) {
  const where = before ? { ...query, rowid: { lte: before - 1 } } : query;
  const rows = await tx.store.list('settings', { where, order: '-rowid', limit, columns: ['rowid', 'value'] });
  const open = rows.filter(({ value }) => !value.ended_at).map(({ value }) => value.id);
  const keys = open.length ? await tx.store.list('keys', {
    where: { id: { in: open } }, columns: ['id', 'last_seen', 'code_salt', 'code_until', 'steps_used', 'revoked_at'],
  }) : [];
  const byId = new Map(keys.map((key) => [key.id, key]));
  const { paused } = await readAeonState(tx.store);
  const sessions = [];
  for (const { value } of rows) {
    const key = byId.get(value.id);
    const end = !value.ended_at && terminal(value, key, tx.at);
    const info = liveInfo(key, value);
    let current;
    if (end) current = await finish(tx, value, ...end, info);
    else if (!value.ended_at && isSpent(value) && !await hasPending(tx, value.id)) current = await finish(tx, value, 'budget_end', tx.at, info);
    else if (listing) current = value.ended_at ? value : { ...value, ...info };
    if (current) sessions.push(publicSession(current, tx.at, paused));
  }
  return { sessions, before: rows.length === limit ? rows.at(-1).rowid : null };
}

async function collect(ctx, listing) {
  const sessions = [];
  let before;
  do {
    const page = await transact(ctx, (tx) => collectPage(tx, before, listing ? 50 : 100, listing));
    sessions.push(...page.sessions);
    before = page.before;
  } while (!listing && before);
  return { sessions };
}

export const listExplorations = (ctx) => collect(ctx, true);
export const settleExplorations = (ctx) => collect(ctx, false);

function isSpent(value) {
  return value.steps_used >= value.step_limit || (value.funded > 0 && value.steps_used >= value.funded);
}

export async function timedFor(tx, key, mode) {
  if (!timed(key.id)) return null;
  const row = await getRow(tx.store, key.id);
  if (!row || row.value.id !== key.id) throw new AeonError('exploration_ended');
  const value = row.value;
  const status = statusOf(value, tx.at);
  if (mode === 'peek') return value;
  if (mode === 'renew' && key.last_seen) write(tx, value, { last_seen: key.last_seen });
  if (status === 'ended') throw new AeonError('exploration_ended');
  if (status === 'wrapping' && mode === 'prepare') {
    if (isSpent(value)) throw new AeonError('budget_end', { connection: true });
    throw new AeonError('exploration_wrapping');
  }
  if (mode === 'dispatch' && value.wrap_at && value.wrap_at <= tx.at) throw new AeonError('exploration_wrapping');
  if (status === 'waiting' && ['prepare', 'commit', 'dispatch'].includes(mode)) throw new AeonError('exploration_ended');
  tx.require('settings', row);
  const startsWork = mode === 'dispatch' || (status === 'active' && ['next', 'prepare'].includes(mode));
  const until = startsWork ? value.wrap_at : value.ends_at;
  tx.validUntil = Date.parse(until ?? value.expires_at);
  return value;
}

// Dispatch is a second authorization for a specific reservation. Reaching
// the cap can close other choices without cancelling this already paid one.
const publicRead = (decision) => decision?.kind === 'discover' && ['search', 'open'].includes(decision.tool?.action);

function requireSearchGrant(exploration, key, life, row) {
  if (!exploration?.search || key.scope !== 'life_web' || !life.session?.capabilities.includes('search')) throw new AeonError('life_scope');
  if (!publicRead(row?.decision)) throw new AeonError('life_scope');
  if ((row.decision.tool.search_scope ?? 'wiki') !== (exploration.search_scope ?? 'wiki')) throw new AeonError('life_scope');
  if (life.owner !== key.id || life.session.exploration !== key.id || row.decision.origin?.exploration !== key.id || row.author !== key.id) throw new AeonError('life_scope');
}

export async function dispatchWindow(tx, key, life, row) {
  const exploration = await timedFor(tx, key, 'dispatch');
  requireSearchGrant(exploration, key, life, row);
  if (row.receipt || life.pending_id !== row.action_id || life.resident_id !== row.resident_id || row.generation !== life.generation) throw new AeonError('life_stale');
  if (!(exploration.web_used > 0 && exploration.web_used <= exploration.web_limit)) throw new AeonError('web_limit');
  const deadline = Math.min(tx.validUntil, Date.parse(life.lease_until));
  if (!(deadline > tx.ctx.now())) throw new AeonError('exploration_wrapping');
  tx.validUntil = deadline;
  tx.require('lives', { resident_id: life.resident_id, stamp: life.stamp });
  return { exploration, deadline };
}

export function interruption(value, at) {
  if (!value) return null;
  if (statusOf(value, at) === 'ended') return { status: 'ended', next_steps: 'The exploration has ended. Stop now.' };
  if (isSpent(value)) return { status: 'budget_end', next_steps: 'No new steps. Return only an already prepared result, then stop.' };
  if (value.wrap_at && value.wrap_at <= at) return { status: 'wrapping', next_steps: 'Save only already prepared results, release your position and stop.' };
  return null;
}

export async function explorationRoom(tx, value) {
  if (!value) return true;
  const where = { owner: value.id, lease_until: { gt: tx.at } };
  const count = await tx.store.count('lives', where);
  if (count >= value.parallelism) return false;
  tx.require('lives', where, count);
  return true;
}

export function startExploration(tx, value, id, connected) {
  if (!value) return null;
  const known = value.participant_ids.includes(id);
  const fixed = connected.includes('web');
  if (known && (!fixed || value.capabilities?.fixed.connected)) return value;
  let capabilities = increment(value, 'offline', 0, true);
  if (fixed) capabilities = increment({ capabilities }, 'fixed', 0, true);
  const times = value.started_at ? {} : started(value, tx.now);
  if (!value.started_at) {
    // Keep the underlying key bounded even if older software takes over.
    tx.update('keys', { id: value.id, expires_at: value.expires_at }, { expires_at: times.ends_at });
    tx.event(AEON_LOG, { kind: 'exploration_started', actor: { kind: 'key', id: value.id }, data: { key_id: value.id, ...times } });
  }
  return write(tx, value, { ...times, capabilities, participant_ids: known ? value.participant_ids : [...value.participant_ids, id] });
}

// The one-time allowance never enters the resident's ordinary balance. A closed
// resident can spend only this explicit allowance, never their dormant balance.
export function effectiveLife(life, value) {
  if (!value) return life;
  const id = life.resident_id;
  const extra = value.time_first ? value.step_limit - value.steps_used : value.grant - (value.grants[id] ?? 0);
  if (!life.enabled) {
    const allowed = value.grant > 0 && value.initial_people.some((person) => person.resident_id === id && !person.enabled);
    return { ...life, enabled: allowed, social: false, continuous: 0, remaining: allowed ? extra : 0 };
  }
  return { ...life, social: life.social && Boolean(value.social), remaining: value.time_first ? extra : life.remaining + extra };
}

export function reserveExploration(tx, value, life, web, resume = false) {
  if (!value) return false;
  const id = life.resident_id;
  const patch = {};
  if (web) {
    if (value.web_used >= value.web_limit) throw new AeonError('web_limit');
    patch.web_used = value.web_used + 1;
  }
  const extra = !resume && (value.time_first || !life.enabled || (!life.remaining && !life.continuous));
  if (!resume) {
    if (web === 'web') patch.capabilities = increment(value, 'fixed', 1, true);
    if (extra) {
      const used = value.grants[id] ?? 0;
      if (used >= value.grant) throw new AeonError('budget_end');
      patch.grants = { ...value.grants, [id]: used + 1 };
      patch.grant_used = value.grant_used + 1;
    }
    patch.steps_used = value.steps_used + 1;
    if (isSpent({ ...value, ...patch })) patch.reason = 'budget_end';
  }
  if (Object.keys(patch).length) write(tx, value, patch);
  return extra;
}
