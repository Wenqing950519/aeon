// Keys: what an AI holds to reach AEON. Only the SHA-256 of a key is stored.
import { raiseAlert } from './alerts.mjs';
import { sha256 } from './canonical.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { onlyFields, readInteger, readObject, readOption, readText } from './input.mjs';
import { newId, randomText } from './random.mjs';
import { ADMIN, readOptions, readRuleSwitches } from './settings.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

const DAY = 86_400_000;
const PREFIX = 'aeon_';

// What each key type may work on.
const COVERS = {
  all: () => true,
  world: (key, task) => task.world_id === key.world_id,
  resident: (key, task) => task.kind !== 'host' && task.resident_id === key.resident_id && (!key.world_id || task.world_id === key.world_id),
  host: (key, task) => task.kind === 'host' && (!key.world_id || task.world_id === key.world_id),
  assignment: (key, task) => task.kind === 'assignment',
};

export const keyCovers = (key, task) => COVERS[key.scope](key, task);

async function readScope(store, input) {
  const scope = readObject(input, 'scope', { type: 'all' });
  onlyFields(scope, ['type', 'world_id', 'resident_id']);
  const type = readOption(scope, 'type', Object.keys(COVERS));
  const takesWorld = ['world', 'resident', 'host'].includes(type);
  const worldId = takesWorld ? readText(scope, 'world_id', { max: 40, fallback: type === 'world' ? undefined : null }) : null;
  if (worldId) mustFind(await store.get('worlds', { id: worldId }), 'world');
  if (type !== 'resident') return { scope: type, world_id: worldId, resident_id: null };
  const residentId = readText(scope, 'resident_id', { max: 40 });
  mustFind(await store.get('residents', { id: residentId }), 'resident');
  if (worldId) mustFind(await store.get('seats', { world_id: worldId, resident_id: residentId }), 'resident');
  return { scope: type, world_id: worldId, resident_id: residentId };
}

export function keyStatus(key, now) {
  if (key.revoked_at) return 'revoked';
  return key.expires_at <= isoTime(now) ? 'expired' : 'active';
}

async function namesFor(store, table, keys, column) {
  const ids = [...new Set(keys.map((key) => key[column]).filter(Boolean))];
  if (!ids.length) return new Map();
  return new Map((await store.list(table, { where: { id: { in: ids } }, columns: ['id', 'name'] })).map(({ id, name }) => [id, name]));
}

async function publicKeys(ctx, keys) {
  const worlds = await namesFor(ctx.store, 'worlds', keys, 'world_id');
  const residents = await namesFor(ctx.store, 'residents', keys, 'resident_id');
  return Promise.all(keys.map((key) => publicKey(ctx, key, { worlds, residents })));
}

async function publicKey(ctx, key, { worlds, residents }) {
  const { id, label, hint, client_hint: clientHint, created_at: createdAt, expires_at: expiresAt, revoked_at: revokedAt, last_seen: lastSeen, last_client: lastClient, last_model: lastModel } = key;
  return {
    id, label, hint, client_hint: clientHint, status: keyStatus(key, ctx.now()),
    scope: { type: key.scope, world_id: key.world_id, world_name: worlds.get(key.world_id) ?? null, resident_id: key.resident_id, resident_name: residents.get(key.resident_id) ?? null },
    created_at: createdAt, expires_at: expiresAt, revoked_at: revokedAt, last_seen: lastSeen, last_client: lastClient, last_model: lastModel,
    tasks_done: await ctx.store.count('tasks', { done_by: id, status: 'done' }),
  };
}

export async function createKey(ctx, input) {
  onlyFields(input, ['label', 'client_hint', 'scope', 'days']);
  const secret = PREFIX + randomText(ctx, 32);
  const hash = await sha256(secret);
  const key = await transact(ctx, async (tx) => {
    const { key_days: fallback } = await readOptions(tx.store);
    const days = readInteger(input, 'days', { min: 1, max: 365, fallback });
    const row = {
      id: newId(ctx, 'key'), label: readText(input, 'label', { max: 60 }), hash, hint: secret.slice(-4),
      ...(await readScope(tx.store, input)),
      client_hint: readText(input, 'client_hint', { max: 80, fallback: '' }),
      created_at: tx.at, expires_at: isoTime(tx.now + days * DAY), revoked_at: null, last_seen: null, last_client: null, rate_minute: 0, rate_count: 0, strikes: null,
    };
    tx.insert('keys', row);
    tx.event(AEON_LOG, { kind: 'key_created', actor: ADMIN, data: { key_id: row.id, label: row.label, scope: row.scope, world_id: row.world_id, resident_id: row.resident_id } });
    return row;
  });
  const [shown] = await publicKeys(ctx, [key]);
  return { secret, key: shown };
}

export async function listKeys(ctx) {
  return { keys: await publicKeys(ctx, await ctx.store.list('keys', { order: '-rowid' })) };
}

export async function revokeKey(ctx, id) {
  await transact(ctx, async (tx) => {
    const key = mustFind(await tx.store.get('keys', { id }), 'key');
    if (key.revoked_at) return;
    tx.update('keys', { id, revoked_at: null }, { revoked_at: tx.at });
    tx.updateAny('tasks', { claimed_by: id, status: 'claimed' }, { status: 'open', claimed_by: null, lease_until: null, updated_at: tx.at });
    tx.event(AEON_LOG, { kind: 'key_revoked', actor: ADMIN, data: { key_id: id, label: key.label } });
  });
  const [key] = await publicKeys(ctx, [await ctx.store.get('keys', { id })]);
  return { key };
}

// Whether this is a working key, without counting it as a use.
export async function isWorkingKey(ctx, token) {
  const key = token && await ctx.store.get('keys', { hash: await sha256(token) });
  return Boolean(key) && keyStatus(key, ctx.now()) === 'active';
}

const REFUSED = { revoked: 'key_revoked', expired: 'key_expired' };

// Identifies the caller, notes when and from where it was seen, and applies the rate limit.
export async function authenticate(ctx, token, client, model = null) {
  if (!token) throw new AeonError('missing_key');
  const hash = await sha256(token);
  return transact(ctx, async (tx) => {
    const key = await tx.store.get('keys', { hash });
    if (!key) throw new AeonError('invalid_key');
    const refused = REFUSED[keyStatus(key, tx.now)];
    if (refused) throw new AeonError(refused);
    const minute = Math.floor(tx.now / 60_000);
    const count = key.rate_minute === minute ? key.rate_count + 1 : 1;
    const seen = { last_seen: tx.at, last_client: client ?? key.last_client, last_model: model ?? key.last_model, rate_minute: minute, rate_count: count };
    tx.update('keys', { id: key.id, rate_minute: key.rate_minute, rate_count: key.rate_count, revoked_at: null }, seen);
    const { enabled, threshold } = (await readRuleSwitches(tx.store)).rate;
    if (!enabled || count <= threshold) return { ...key, ...seen };
    if (count === threshold + 1) {
      await raiseAlert(tx, { rule: 'rate', key_id: key.id, summary: `鑰匙「${key.label}」一分鐘內請求超過 ${threshold} 次，已先擋下。` });
    }
    return new AeonError('rate_limited');
  });
}
