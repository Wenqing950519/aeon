// Unit of work. A command reads, collects writes, and commits them in one atomic batch.
// When another command got there first the whole command runs again on fresh data, so callers
// never see the race. Reads are not part of the batch: whatever a command relies on and does not
// itself write must be named with require(), or another command can change it in between.
import { hashOf } from './canonical.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { ConflictError } from '../store/schema.mjs';

const MAX_ATTEMPTS = 40;
export const AEON_LOG = '_aeon';
export const GENESIS = '0'.repeat(64);

export const isoTime = (ms) => new Date(ms).toISOString();

export const eventHash = ({ world_id, seq, round, kind, actor, data, at, prev_hash }) =>
  hashOf({ world_id, seq, round, kind, actor, data, at, prev_hash });

async function chainEvents(store, pending) {
  const rows = [];
  for (const [worldId, events] of Map.groupBy(pending, (event) => event.world_id)) {
    const [last] = await store.list('events', { where: { world_id: worldId }, order: '-seq', limit: 1 });
    let { seq, hash } = last ?? { seq: 0, hash: GENESIS };
    for (const event of events) {
      seq += 1;
      const row = { ...event, seq, prev_hash: hash };
      hash = await eventHash(row);
      rows.push({ op: 'insert', table: 'events', row: { ...row, hash } });
    }
  }
  return rows;
}

// Each setting is read once per command, so what the command decided on is what its guards compare with.
function withSteadySettings(store) {
  const seen = new Map();
  return {
    ...store,
    get(table, where) {
      if (table !== 'settings') return store.get(table, where);
      if (!seen.has(where.key)) seen.set(where.key, store.get(table, where));
      return seen.get(where.key);
    },
  };
}

function createTx(ctx) {
  const requirements = [];
  const operations = [];
  const pendingEvents = [];
  const worlds = new Map();
  const changed = new Set();
  const now = ctx.now();
  const at = isoTime(now);

  return {
    ctx,
    now,
    at,
    store: withSteadySettings(ctx.store),

    insert: (table, row) => operations.push({ op: 'insert', table, row }),
    update: (table, where, patch, expect = 1) => operations.push({ op: 'update', table, where, patch, expect }),
    updateAny: (table, where, patch) => operations.push({ op: 'update', table, where, patch }),
    remove: (table, where) => operations.push({ op: 'delete', table, where }),
    require: (table, where, count = 1) => requirements.push({ op: 'require', table, where, count }),

    // Data must be plain JSON: it is hashed now and read back later.
    event: (worldId, { round = 0, kind, actor, data = {} }) =>
      pendingEvents.push({ world_id: worldId, round, kind, actor, data: JSON.parse(JSON.stringify(data)), at }),

    // One shared copy per command, so every helper sees the changes made by the others.
    async world(id) {
      if (!worlds.has(id)) worlds.set(id, mustFind(await ctx.store.get('worlds', { id }), 'world'));
      return worlds.get(id);
    },
    saveWorld: (world) => changed.add(world),

    async commit() {
      const updates = [...changed].map((world) => ({
        op: 'update', table: 'worlds', where: { id: world.id, revision: world.revision }, expect: 1,
        patch: { ...world, revision: world.revision + 1, updated_at: at },
      }));
      const events = await chainEvents(ctx.store, pendingEvents);
      const batch = [...requirements, ...updates, ...operations, ...events];
      if (batch.length) await ctx.store.commit(batch);
    },
  };
}

export async function transact(ctx, build) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const tx = createTx(ctx);
    const result = await build(tx);
    try {
      await tx.commit();
    } catch (error) {
      if (error instanceof ConflictError) continue;
      throw error;
    }
    if (result instanceof AeonError) throw result;
    return result;
  }
  throw new AeonError('busy');
}
