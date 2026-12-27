// A person carrying an unanswered prompt needs no life, activity, or district slot. Use a separate namespace from
// connection sessions and from real by-hand visits. Its request id is the fixed deadline, even if settings change.
import { BY_HAND } from './life-scope.mjs';
import { readOptions } from './settings.mjs';
import { isoTime } from './tx.mjs';

export const CHAT_CLIENT = '聊天 AI（用貼的）';
const PREFIX = 'paste:';
const marker = (id) => PREFIX + id;
const all = { gt: PREFIX, lte: PREFIX + '~' };
const current = (id, at) => ({ key_id: marker(id), request_id: { gt: at } });

export const dropPrompt = (tx, id) => tx.remove('life_sessions', { key_id: marker(id) });
export const clearPrompts = (tx) => tx.remove('life_sessions', { key_id: all });
export const requireFree = (tx, id) => tx.require('life_sessions', current(id, tx.at), 0);

// Both directions matter: if an AI got here first this command must see its lease, and if the prompt got here first
// the AI must see its marker. A second look at the same prompt does not extend the wait.
export async function holdPrompt(tx, id, life) {
  if (life) tx.require('lives', { resident_id: id, stamp: life.stamp });
  else tx.require('lives', { resident_id: id }, 0);
  const held = await tx.store.get('life_sessions', current(id, tx.at));
  if (held) {
    tx.require('life_sessions', held);
    return;
  }
  requireFree(tx, id);
  const { lease_minutes } = await readOptions(tx.store);
  const until = isoTime(tx.now + lease_minutes * 60_000);
  dropPrompt(tx, id);
  tx.insert('life_sessions', { key_id: marker(id), request_id: until, created_at: tx.at, step_limit: 1, used: 0 });
}

// Read both halves in one snapshot. The derived rows are for display and selection only, never written back.
export async function visibleLives(store, at, options = {}) {
  const ids = options.where?.resident_id;
  const scope = typeof ids === 'string' ? marker(ids) : ids?.in ? { in: ids.in.map(marker) } : all;
  const [lives, holds] = await store.readAll([
    { table: 'lives', ...options },
    { table: 'life_sessions', where: { key_id: scope, request_id: { gt: at } }, columns: ['key_id', 'request_id'] },
  ]);
  if (!holds.length) return lives;
  const until = new Map(holds.map((row) => [row.key_id, row.request_id]));
  const session = { client: CHAT_CLIENT, model: null, capabilities: ['offline'] };
  return lives.map((life) => {
    const lease_until = until.get(marker(life.resident_id));
    return lease_until && life.enabled && !(life.lease_until > at) ? { ...life, owner: BY_HAND.id, lease_until, session } : life;
  });
}
