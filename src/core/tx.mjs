// Unit of work. A command reads, collects writes, and commits them in one atomic batch.
// When another command got there first the whole command runs again on fresh data, so callers
// never see the race. Reads are not part of the batch: whatever a command relies on and does not
// itself write must be named with require(), or another command can change it in between.
import { hashOf } from './canonical.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { progressAfter } from './progress.mjs';
import { newId } from './random.mjs';
import { ConflictError, HERE_ONLY } from '../store/schema.mjs';

const MAX_ATTEMPTS = 40;
export const AEON_LOG = '_aeon';
export const GENESIS = '0'.repeat(64);

export const isoTime = (ms) => new Date(ms).toISOString();

// Always later than the last change, even within one millisecond: this time is how a second change notices the first.
export const laterThan = (before, at) => (at > before ? at : isoTime(Date.parse(before) + 1));

export const eventHash = ({ world_id, seq, round, kind, actor, data, at, prev_hash }) =>
  hashOf({ world_id, seq, round, kind, actor, data, at, prev_hash });

const lastEvent = async (store, worldId) => (await store.list('events', { where: { world_id: worldId }, order: '-seq', limit: 1 }))[0];

async function chainEvents(store, pending, replaced) {
  const guards = [];
  const rows = [];
  for (const [worldId, events] of Map.groupBy(pending, (event) => event.world_id)) {
    const isNew = replaced.has(worldId);
    const last = isNew ? replaced.get(worldId) : await lastEvent(store, worldId);
    let { seq, hash } = last ?? { seq: 0, hash: GENESIS };
    // A backup may take the place of everything while this command is at work. Then the entry before is not there any more.
    if (last && !isNew) guards.push({ op: 'require', table: 'events', where: { world_id: worldId, seq, hash }, count: 1 });
    for (const event of events) {
      seq += 1;
      const row = { ...event, seq, prev_hash: hash };
      hash = await eventHash(row);
      rows.push({ op: 'insert', table: 'events', row: { ...row, hash } });
    }
  }
  return { guards, rows };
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
  const replacedLogs = new Map();
  const worlds = new Map();
  const changed = new Set();
  let source = null;
  const now = ctx.now();
  const at = isoTime(now);

  return {
    ctx,
    now,
    at,
    store: withSteadySettings(ctx.store),
    pieces: new Map(), // rows that pieces.mjs adds, each once however many answers share it

    insert: (table, row) => operations.push({ op: 'insert', table, row }),
    update: (table, where, patch, expect = 1) => operations.push({ op: 'update', table, where, patch, expect }),
    updateAny: (table, where, patch) => operations.push({ op: 'update', table, where, patch }),
    remove: (table, where) => operations.push({ op: 'delete', table, where }),
    require: (table, where, count = 1) => requirements.push({ op: 'require', table, where, count }),

    // Data must be plain JSON: it is hashed now and read back later.
    event: (worldId, { round = 0, kind, actor, data = {} }) =>
      pendingEvents.push({ world_id: worldId, round, kind, actor, data: JSON.parse(JSON.stringify(data)), at }),
    // A pasted batch may settle the round and propose its lessons in this same transaction.
    settled: (worldId, round) => pendingEvents.some((e) => e.world_id === worldId && e.round === round && e.kind === 'round_settled'),

    // For a command that writes a whole log anew: the entry its own events follow, if the new log has any.
    replaceLog: (worldId, last) => replacedLogs.set(worldId, last),
    exchange: () => operations.push({ op: 'exchange' }),
    // First of all, these rows give way to what a copy of the data holds. Only copies.mjs, on somebody's own computer.
    takeFrom(file, rows) {
      source = { file, rows };
    },

    // One shared copy per command, so every helper sees the changes made by the others.
    async world(id) {
      if (!worlds.has(id)) worlds.set(id, mustFind(await ctx.store.get('worlds', { id }), 'world'));
      return worlds.get(id);
    },
    saveWorld: (world) => changed.add(world),

    // The revision of a world guards everything written in it, so it has to be read before what depends on it.
    // A task read first could be one step behind the world it is then paired with.
    async task(id) {
      const found = async () => mustFind(await ctx.store.get('tasks', { id }), 'task');
      const task = await found();
      if (!task.world_id) return task;
      await this.world(task.world_id);
      return found();
    },

    async commit() {
      // Whatever moves a world on also saves it, so its revision guards its progress as well.
      const updates = [...changed].map((world) => ({
        op: 'update', table: 'worlds', where: { id: world.id, revision: world.revision }, expect: 1,
        patch: { ...world, progress: progressAfter(world.progress, pendingEvents.filter(({ world_id: id }) => id === world.id)), revision: world.revision + 1, updated_at: at },
      }));
      const events = await chainEvents(ctx.store, pendingEvents, replacedLogs);
      const pieces = [...this.pieces.values()].map((row) => ({ op: 'keep', table: 'pieces', row }));
      const batch = [...requirements, ...events.guards, ...updates, ...operations, ...pieces, ...events.rows];
      if (!batch.length) return;
      // Two marks of the last change: of anything at all, and of what a backup holds.
      const holdsMore = source || batch.some(({ op, table }) => op !== 'require' && !HERE_ONLY.includes(table));
      const stamp = newId(ctx, 'chg');
      batch.push(...['aeon', ...(holdsMore ? ['contents'] : [])].map((id) => ({ op: 'put', table: 'changes', row: { id, stamp } })));
      // A long read may cross a timed authorization boundary before the batch is ready.
      if (this.validUntil && ctx.now() >= this.validUntil) throw new ConflictError();
      if (source) await ctx.store.commitFrom(source.file, source.rows, batch);
      else await ctx.store.commit(batch);
    },
  };
}

// Stage a command for validation only. Discard every pending operation.
export const previewCommand = (ctx, build) => build(createTx(ctx));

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
