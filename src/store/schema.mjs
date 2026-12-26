// Table definitions shared by every storage driver.
//
// The storage interface is asynchronous and record based, so core code never writes SQL:
//   get(table, where)                       one row or null
//   list(table, { where, order, limit, columns })
//                                           rows, insertion order by default, whole unless columns are named
//   count(table, where)
//   commit(ops)                             one atomic batch, all or nothing
//   close()
//
// `where` maps a column to a value, or to { in, gt, lte, ne }.
// `order` is a column name, with a leading "-" for descending; "rowid" is insertion order.
// ops: { op: 'insert', table, row }
//      { op: 'update', table, where, patch, expect? }   expect = number of rows that must change
//      { op: 'delete', table, where }
//      { op: 'require', table, where, count }           the batch fails unless this still holds
// A failed expectation or a uniqueness violation rolls back and throws ConflictError.

export class ConflictError extends Error {}

const ID = 'TEXT PRIMARY KEY';
const TEXT = 'TEXT NOT NULL';
const OPTIONAL = 'TEXT';
const INTEGER = 'INTEGER NOT NULL';

// JSON columns are stored as text and BOOL columns as 0 or 1; drivers convert both ways.
export const TABLES = {
  settings: { key: ID, value: 'JSON' },
  residents: {
    id: ID, name: TEXT, persona: TEXT, core: 'JSON', color: TEXT, status: TEXT, head_version: TEXT,
    auto_approve: 'BOOL', demo: 'BOOL', created_at: TEXT, updated_at: TEXT,
  },
  memory_versions: {
    id: ID, resident_id: TEXT, seq: INTEGER, parent_id: OPTIONAL, reason: TEXT, items: 'JSON',
    hash: TEXT, note: OPTIONAL, created_at: TEXT,
  },
  lessons: {
    id: ID, resident_id: TEXT, text: TEXT, kind: TEXT, importance: INTEGER, source: 'JSON',
    proposed_by: TEXT, status: TEXT, flags: 'JSON', note: OPTIONAL, final_text: OPTIONAL,
    version_id: OPTIONAL, created_at: TEXT, reviewed_at: OPTIONAL,
  },
  worlds: {
    id: ID, name: TEXT, template: TEXT, purpose: TEXT, config: 'JSON', limits: 'JSON', mode: TEXT,
    guidelines: TEXT, status: TEXT, pause_reason: OPTIONAL, round: INTEGER, round_status: TEXT,
    revision: INTEGER, seed: INTEGER, state: 'JSON', freeze_memory: 'BOOL', demo: 'BOOL',
    created_at: TEXT, updated_at: TEXT,
  },
  seats: { world_id: TEXT, seat: TEXT, resident_id: TEXT, memory_version: OPTIONAL },
  events: {
    world_id: TEXT, seq: INTEGER, round: INTEGER, kind: TEXT, actor: 'JSON', data: 'JSON',
    at: TEXT, prev_hash: TEXT, hash: TEXT,
  },
  tasks: {
    id: ID, kind: TEXT, world_id: OPTIONAL, seat: OPTIONAL, resident_id: OPTIONAL, round: INTEGER,
    title: TEXT, brief: TEXT, deliverable: OPTIONAL, status: TEXT, claimed_by: OPTIONAL, last_key: OPTIONAL,
    done_by: OPTIONAL, done_via: OPTIONAL, done_client: OPTIONAL, done_model: OPTIONAL, lease_until: OPTIONAL, attempts: INTEGER, expiries: INTEGER,
    memory_version: OPTIONAL, result: 'JSON', created_at: TEXT, updated_at: TEXT,
  },
  keys: {
    id: ID, label: TEXT, hash: TEXT, hint: TEXT, scope: TEXT, world_id: OPTIONAL, resident_id: OPTIONAL,
    client_hint: TEXT, created_at: TEXT, expires_at: TEXT, revoked_at: OPTIONAL, last_seen: OPTIONAL, last_client: OPTIONAL, last_model: OPTIONAL,
    rate_minute: INTEGER, rate_count: INTEGER, strikes: 'JSON',
  },
  alerts: {
    id: ID, world_id: OPTIONAL, severity: TEXT, rule: TEXT, summary: TEXT, detail: 'JSON',
    task_id: OPTIONAL, key_id: OPTIONAL, status: TEXT, count: INTEGER, ack_note: OPTIONAL,
    created_at: TEXT, last_at: TEXT, acked_at: OPTIONAL,
  },
};

// Optional columns added after the first databases were made. The local driver adds the ones that are
// missing; D1 gets every change of this file as a numbered file in migrations/.
export const ADDED = [['tasks', 'done_via'], ['tasks', 'done_client'], ['tasks', 'done_model'], ['keys', 'last_model']];

const SQL_TYPES = { JSON: 'TEXT NOT NULL', BOOL: 'INTEGER NOT NULL' };

const createTable = ([name, columns]) =>
  `CREATE TABLE IF NOT EXISTS ${name} (${Object.entries(columns).map(([column, type]) => `${column} ${SQL_TYPES[type] ?? type}`).join(', ')})`;

const appendOnly = (table) =>
  `CREATE TRIGGER IF NOT EXISTS ${table}_append_only BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, '${table} is append only'); END`;

export const DDL = [
  ...Object.entries(TABLES).map(createTable),
  'CREATE UNIQUE INDEX IF NOT EXISTS memory_seq ON memory_versions(resident_id, seq)',
  'CREATE UNIQUE INDEX IF NOT EXISTS seat_name ON seats(world_id, seat)',
  'CREATE UNIQUE INDEX IF NOT EXISTS seat_resident ON seats(world_id, resident_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS event_seq ON events(world_id, seq)',
  'CREATE UNIQUE INDEX IF NOT EXISTS key_hash ON keys(hash)',
  // One decision per seat per round, one ruling per round, one active claim per key.
  "CREATE UNIQUE INDEX IF NOT EXISTS turn_once ON tasks(world_id, round, seat) WHERE kind = 'turn'",
  "CREATE UNIQUE INDEX IF NOT EXISTS host_once ON tasks(world_id, round) WHERE kind = 'host'",
  "CREATE UNIQUE INDEX IF NOT EXISTS one_claim ON tasks(claimed_by) WHERE status = 'claimed'",
  // One index for each way the pages and the queue look things up, so that a read never walks through
  // the whole history. On D1 every row walked through is billed.
  'DROP INDEX IF EXISTS task_status',
  'CREATE INDEX IF NOT EXISTS task_open ON tasks(status)',
  'CREATE INDEX IF NOT EXISTS task_kind ON tasks(kind, status)',
  'CREATE INDEX IF NOT EXISTS task_world ON tasks(world_id, status)',
  'CREATE INDEX IF NOT EXISTS task_round ON tasks(world_id, round)',
  'CREATE INDEX IF NOT EXISTS task_resident ON tasks(resident_id, status)',
  'CREATE INDEX IF NOT EXISTS task_author ON tasks(done_by, status)',
  'CREATE INDEX IF NOT EXISTS task_last_key ON tasks(last_key, updated_at)',
  'CREATE INDEX IF NOT EXISTS seat_by_resident ON seats(resident_id)',
  'CREATE INDEX IF NOT EXISTS event_kind ON events(world_id, kind, seq)',
  'CREATE INDEX IF NOT EXISTS lesson_status ON lessons(status)',
  'CREATE INDEX IF NOT EXISTS lesson_resident ON lessons(resident_id, status)',
  'CREATE INDEX IF NOT EXISTS alert_status ON alerts(status, severity)',
  appendOnly('events'),
  appendOnly('memory_versions'),
];
