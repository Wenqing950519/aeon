// Keys: what an AI holds to reach AEON. Only the SHA-256 of a key is stored.
import { raiseAlert } from './alerts.mjs';
import { sha256 } from './canonical.mjs';
import { titleOf } from './district.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { timedFor } from './exploration.mjs';
import { isCopy, isStudy, releaseLife } from './identity.mjs';
import { onlyFields, readFlag, readInteger, readObject, readOption, readText } from './input.mjs';
import { codeStatus, makeSecret, plainCode, secretFrom } from './key-codes.mjs';
import { dailyScope, groupOf, keyScope } from './life-scope.mjs';
import { newId } from './random.mjs';
import { ADMIN, readOptions, readRuleSwitches } from './settings.mjs';
import { forConnection } from './spaces.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

const DAY = 86_400_000;

// Check both names and values before recording a client label, returning a field
// error or adding material to history. Never echo the offending field.
export function keepKeysOutOfContent(input) {
  const text = typeof input === 'string' ? input : JSON.stringify(input);
  if (/aeon_[a-z2-7]{32}/i.test(text)) {
    throw new AeonError('invalid_input', { field: 'text', zh: '含有疑似鑰匙的文字，請移除後再送出。', en: 'must not contain an access key' });
  }
}

// What each key type may work on.
const COVERS = {
  all: () => true,
  world: (key, task) => task.world_id === key.world_id,
  resident: (key, task) => task.kind !== 'host' && task.resident_id === key.resident_id && (!key.world_id || task.world_id === key.world_id),
  host: (key, task) => task.kind === 'host' && (!key.world_id || task.world_id === key.world_id),
  assignment: (key, task) => task.kind === 'assignment',
  life: () => false,
  life_web: () => false,
};

export const isLifeKey = (key) => ['life', 'life_web'].includes(key.scope);

export function keyCovers(key, task) {
  if (isStudy(task.world_id) && task.world_id !== key.world_id) return false;
  if (!task.world_id && isCopy(task.resident_id) && key.resident_id !== task.resident_id) return false;
  return COVERS[key.scope](key, task);
}

async function readScope(store, input) {
  const scope = readObject(input, 'scope', { type: 'all' });
  const type = readOption(scope, 'type', Object.keys(COVERS));
  if (isLifeKey({ scope: type })) return dailyScope(store, scope);
  onlyFields(scope, ['type', 'world_id', 'resident_id']);
  const takesWorld = ['world', 'resident', 'host'].includes(type);
  const worldId = takesWorld ? readText(scope, 'world_id', { max: 40, fallback: type === 'world' ? undefined : null }) : null;
  if (worldId) mustFind(await store.get('worlds', { id: worldId }), 'world');
  if (type !== 'resident') return { scope: type, world_id: worldId, resident_id: null };
  const residentId = readText(scope, 'resident_id', { max: 40 });
  mustFind(await store.get('residents', { id: residentId }), 'resident');
  if (worldId) mustFind(await store.get('seats', { world_id: worldId, resident_id: residentId }), 'resident');
  return { scope: type, world_id: worldId, resident_id: residentId };
}

// A connection for daily life that made all the choices it may. It can still finish a step that waits to be finished.
export const isSpent = ({ step_limit: limit, steps_used: used }) => limit !== null && used >= limit;

// Over for good, or null.
function endOf(key, now) {
  if (key.revoked_at) return 'revoked';
  return key.expires_at <= isoTime(now) ? 'expired' : null;
}

// Where a connection stands: the one answer for every list, window and hint.
//   active   an AI is in and may go on
//   waiting  no AI took it up yet        late  nor can one, because its code ran out
//   spent    it made all the choices it may
function statusOf(key, now) {
  const end = endOf(key, now);
  if (end) return end;
  if (isSpent(key)) return 'spent';
  if (key.last_seen) return 'active';
  return codeStatus(key, now) === 'expired' ? 'late' : 'waiting';
}

async function namesFor(store, table, keys, column) {
  const ids = [...new Set(keys.flatMap((key) => column === 'resident_id' ? groupOf(key) ?? key[column] : key[column]).filter(Boolean))];
  if (!ids.length) return new Map();
  return new Map((await store.list(table, { where: { id: { in: ids } }, columns: ['id', 'name'] })).map(({ id, name }) => [id, name]));
}

async function publicKeys(ctx, keys) {
  const agents = keys.filter((key) => !isLifeKey(key)).map(({ id }) => id);
  const [worlds, residents, work, recent] = await Promise.all([
    namesFor(ctx.store, 'worlds', keys, 'world_id'), namesFor(ctx.store, 'residents', keys, 'resident_id'),
    agents.length && ctx.store.countBy('tasks', 'done_by', { status: 'done', done_by: { in: agents } }),
    dailyWork(ctx.store, keys.filter(isLifeKey).map(({ id }) => id)),
  ]);
  return keys.map((key) => publicKey(ctx, key, { worlds, residents, work, recent }));
}

async function dailyWork(store, ids) {
  if (!ids.length) return new Map();
  const rows = await store.list('life_actions', {
    where: { author: { in: ids }, committed_at: { gt: '' } }, order: '-committed_at', limit: 5, per: 'author',
    columns: ['author', 'resident_id', 'decision', 'committed_at', 'result'],
  });
  return Map.groupBy(rows, (row) => row.author);
}

function usageOf(key, recent) {
  if (!isLifeKey(key)) return {};
  const life_recent = (recent.get(key.id) ?? []).map(({ resident_id, decision, committed_at, result }) => ({
    resident_id, title: titleOf(decision.source), kind: decision.kind, at: committed_at, outcome: result.outcome, ...result.environment,
  }));
  return { step_limit: key.step_limit, steps_used: key.steps_used, life_recent };
}

function publicKey(ctx, key, { worlds, residents, work, recent }) {
  const scope = keyScope(key);
  if (scope.resident_ids) scope.resident_names = scope.resident_ids.map((id) => residents.get(id) ?? '已移除');
  const { id, label, hint, client_hint: clientHint, created_at: createdAt, expires_at: expiresAt, revoked_at: revokedAt, last_seen: lastSeen, last_client: lastClient, last_model: lastModel } = key;
  const status = statusOf(key, ctx.now());
  return {
    id, label, hint, client_hint: clientHint, status, code_until: status === 'waiting' ? key.code_until : null,
    scope: { ...scope, world_name: worlds.get(key.world_id) ?? null, resident_name: residents.get(key.resident_id) ?? null },
    created_at: createdAt, expires_at: expiresAt, revoked_at: revokedAt, last_seen: lastSeen, last_client: lastClient, last_model: lastModel,
    tasks_done: isLifeKey(key) ? 0 : work.get(id) ?? 0,
    ...usageOf(key, recent),
  };
}

export async function showKey(ctx, id) {
  const [key] = await publicKeys(ctx, [await ctx.store.get('keys', { id })]);
  return key;
}

// Makes a connection as a part of a command. The secret and the code exist only in this answer. request: the fingerprint
// of what asked for it, if the one who asks wants to be able to ask again.
export async function addKey(tx, input, request, prefix = 'key') {
  onlyFields(input, ['label', 'client_hint', 'scope', 'days', 'step_limit']);
  const { key_days: fallback } = await readOptions(tx.store);
  const days = readInteger(input, 'days', { min: 1, max: 365, fallback });
  if (tx.ctx.research && isLifeKey({ scope: input.scope?.type })) throw new AeonError('daily_only');
  const scope = await readScope(tx.store, input);
  if (input.step_limit !== undefined && !isLifeKey(scope)) throw new AeonError('life_scope');
  const limit = input.step_limit === undefined ? null : readInteger(input, 'step_limit', { min: 1, max: 10000 });
  const expiresAt = isoTime(tx.now + days * DAY);
  const { columns, ...shown } = await makeSecret(tx.ctx, expiresAt);
  const key = {
    id: newId(tx.ctx, prefix), label: readText(input, 'label', { max: 60 }), ...columns, request,
    ...scope, step_limit: limit, steps_used: isLifeKey(scope) ? 0 : null,
    client_hint: readText(input, 'client_hint', { max: 80, fallback: '' }),
    created_at: tx.at, expires_at: expiresAt, revoked_at: null, last_seen: null, last_client: null, rate_minute: 0, rate_count: 0, strikes: null,
  };
  tx.insert('keys', key);
  const audience = key.resident_ids ? { resident_ids: groupOf(key) } : {};
  tx.event(AEON_LOG, { kind: 'key_created', actor: ADMIN, data: { key_id: key.id, label: key.label, scope: key.scope, world_id: key.world_id, resident_id: key.resident_id, ...audience, step_limit: limit } });
  return { key, ...shown };
}

// The same connection for another place: same name, scope and history, but a new secret and a new code. Wherever the old
// one was used is cut off, because a key stands for one place at a time, so an AI that is in needs the word of a person.
// The new one was not seen anywhere yet.
export async function replaceSecret(tx, key, cutOff = false) {
  if (tx.ctx.research && isLifeKey(key)) throw new AeonError('daily_only');
  refuseEnded(key, tx.now);
  if (await timedFor(tx, key, 'renew')) releaseLife(tx, { owner: key.id });
  if (key.last_seen && !cutOff) throw new AeonError('key_in_use');
  const { columns, ...shown } = await makeSecret(tx.ctx, key.expires_at);
  tx.update('keys', { id: key.id, hash: key.hash, last_seen: key.last_seen, revoked_at: null }, { ...columns, last_seen: null, pauses: null });
  tx.event(AEON_LOG, { kind: 'key_renewed', actor: ADMIN, data: { key_id: key.id, label: key.label } });
  return { key, ...shown };
}

export async function renewKey(ctx, id, input) {
  onlyFields(input, ['cut_off']);
  const cutOff = readFlag(input, 'cut_off');
  const { secret, code } = await transact(ctx, async (tx) => replaceSecret(tx, mustFind(await tx.store.get('keys', { id }), 'key'), cutOff));
  return { secret, code, key: await showKey(ctx, id) };
}

export async function listKeys(ctx) {
  return { keys: await publicKeys(ctx, await ctx.store.list('keys', { order: '-rowid' })) };
}

export async function revokeKey(ctx, id) {
  await transact(ctx, async (tx) => {
    const key = mustFind(await tx.store.get('keys', { id }), 'key');
    if (key.revoked_at) return;
    tx.update('keys', { id, revoked_at: null }, { revoked_at: tx.at });
    releaseLife(tx, { owner: id });
    tx.updateAny('tasks', { claimed_by: id, status: 'claimed' }, { status: 'open', claimed_by: null, lease_until: null, updated_at: tx.at });
    tx.event(AEON_LOG, { kind: 'key_revoked', actor: ADMIN, data: { key_id: id, label: key.label } });
  });
  return { key: await showKey(ctx, id) };
}

// Whether this is a working key, without counting it as a use.
export async function isWorkingKey(ctx, token) {
  const key = token && await ctx.store.get('keys', { hash: await sha256(token) });
  return Boolean(key) && !endOf(key, ctx.now());
}

const REFUSED = { revoked: 'key_revoked', expired: 'key_expired' };

function refuseEnded(key, now) {
  const refused = REFUSED[endOf(key, now)];
  if (refused) throw new AeonError(refused);
}

const KEEP = 'Keep this key in a file or a secret setting, never print it, and send it as "Authorization: Bearer <key>".';

// Trades a one-time code for its key. format "curl" answers with a settings file for curl, so that nobody has to read the key.
export async function connect(ctx, input, client) {
  onlyFields(input, ['code', 'client', 'model', 'format']);
  const code = plainCode(readText(input, 'code', { max: 60 }));
  const format = readOption(input, 'format', ['json', 'curl'], 'json');
  const model = readText(input, 'model', { max: 80, fallback: null });
  const hash = await sha256(code);
  const space = await forConnection(ctx, 'code_hash', code);
  return transact(space, async (tx) => {
    const key = await tx.store.get('keys', { code_hash: hash });
    if (!key) throw new AeonError('code_unknown');
    if (space.research && isLifeKey(key)) throw new AeonError('daily_only');
    refuseEnded(key, tx.now);
    await timedFor(tx, key, 'connect');
    const status = codeStatus(key, tx.now);
    if (status !== 'waiting') throw new AeonError(`code_${status}`);
    const secret = await secretFrom(code, key.code_salt);
    tx.update('keys', { id: key.id, code_salt: key.code_salt, revoked_at: null }, { code_salt: null, last_seen: tx.at, last_client: client ?? key.last_client, last_model: model ?? key.last_model });
    tx.event(AEON_LOG, { kind: 'key_connected', actor: { kind: 'key', id: key.id }, data: { key_id: key.id, label: key.label } });
    if (format === 'curl') return `header = "Authorization: Bearer ${secret}"\n`;
    return { key: secret, id: key.id, label: key.label, scope: keyScope(key), expires_at: key.expires_at, next_steps: `${KEEP} Then call ${isLifeKey(key) ? 'life_next' : 'next'}.` };
  });
}

// Identifies the caller, notes when and from where it was seen, and applies the rate limit. client: the name the tool gave
// itself. label: what to call it as long as it has given none. The answer also says when it was seen the time before.
export async function authenticate(ctx, token, client, model = null, label = null) {
  if (!token) throw new AeonError('missing_key');
  keepKeysOutOfContent([client, model, label]);
  const hash = await sha256(token);
  return transact(ctx, async (tx) => {
    const key = await tx.store.get('keys', { hash });
    if (!key) throw new AeonError('invalid_key');
    if (ctx.research && isLifeKey(key)) throw new AeonError('daily_only');
    refuseEnded(key, tx.now);
    const minute = Math.floor(tx.now / 60_000);
    const count = key.rate_minute === minute ? key.rate_count + 1 : 1;
    const seen = { last_seen: tx.at, last_client: client ?? key.last_client ?? label, last_model: model ?? key.last_model, rate_minute: minute, rate_count: count };
    tx.update('keys', { id: key.id, hash: key.hash, rate_minute: key.rate_minute, rate_count: key.rate_count, revoked_at: null }, seen);
    const { enabled, threshold } = (await readRuleSwitches(tx.store)).rate;
    if (!enabled || count <= threshold) return { ...key, ...seen, seen_before: key.last_seen };
    if (count === threshold + 1) {
      await raiseAlert(tx, { rule: 'rate', key_id: key.id, summary: `連線「${key.label}」一分鐘內請求超過 ${threshold} 次，已先擋下。` });
    }
    return new AeonError('rate_limited');
  });
}
