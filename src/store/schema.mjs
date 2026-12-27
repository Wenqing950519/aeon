// Table definitions shared by every storage driver.
//
// The storage interface is asynchronous and record based, so core code never writes SQL:
//   get(table, where)                       one row or null
//   list(table, { where, order, limit, offset, columns, per })
//                                           optional per column applies the limit inside each group
//   count(table, where)
//   countBy(table, column, where, { first, per })  Map of values with a nonzero row count; `first` counts by that
//                                           many leading characters, such as the hour of a time; `per` counts
//                                           inside each group and gives a Map of such Maps
//   readAll([{ table, ...options }])         several lists, all from the same moment
//   commit(ops)                             one atomic batch, all or nothing
//   close()
//
// `where` maps a column to a value, or to { in, nin, gt, lte, ne }. A JSON column knows a value and `ne`.
// `order` is a column name, with a leading "-" for descending. Every table has the column "rowid", the order of insertion.
// ops: { op: 'insert', table, row }
//      { op: 'put', table, row }                        insert, or replace the row with the same id
//      { op: 'keep', table, row }                       insert, unless a row with this id is there already
//      { op: 'update', table, where, patch, expect? }   expect = number of rows that must change
//      { op: 'delete', table, where }
//      { op: 'require', table, where, count }           the batch fails unless this still holds
// A failed expectation or a uniqueness violation rolls back and throws ConflictError.
//
// A backup is put together beside all of this, see twins.mjs: leftovers() and the ops there.

export class ConflictError extends Error {}

// A row with the same id, or in the same place, is there already.
export class DoubleError extends ConflictError {}

// Something outside this program keeps it from its data. reason: 'full' when there is no room left, 'in_use' when another
// program keeps the data to itself, 'no_access' when it cannot be reached or written, 'damaged' when it makes no sense,
// 'too_long' when it takes no row of this length.
export class StorageError extends Error {
  constructor(reason, cause) {
    super(cause.message, { cause });
    this.reason = reason;
  }
}

const ID = 'TEXT PRIMARY KEY';
const TEXT = 'TEXT NOT NULL';
const OPTIONAL = 'TEXT';
const INTEGER = 'INTEGER NOT NULL';

const entry = { id: ID, resident_id: TEXT, subject: TEXT, value: 'JSON', created_at: TEXT };
const RESEARCH = {
  library_books: { id: ID, value: 'JSON', archived_at: OPTIONAL },
  library_pages: { id: ID, book_id: TEXT, page: INTEGER, text: TEXT },
  library_marks: { id: ID, book_id: TEXT, resident_id: TEXT, page: INTEGER, at: TEXT },
  works: { id: ID, resident_id: TEXT, value: 'JSON' },
  corpora: { id: ID, corpus_hash: TEXT, value: 'JSON', created_at: TEXT },
  corpus_pages: { id: ID, corpus_id: TEXT, book_id: TEXT, page: INTEGER, text: TEXT },
  resident_beliefs: entry,
  entity_impressions: entry,
  social_relations: entry,
  experiments: { id: ID, value: 'JSON', created_at: TEXT },
};

// JSON columns are stored as text and BOOL columns as 0 or 1; drivers convert both ways. Every table comes after the ones
// its rows point at: a backup is written and read in this order.
export const TABLES = {
  settings: { key: ID, value: 'JSON' },
  eras: { id: ID, name: TEXT, kind: TEXT, version: INTEGER, serial: INTEGER, created_at: TEXT },
  cast_profiles: { id: ID, era_id: TEXT, ordinal: INTEGER, batch: TEXT, name: TEXT, persona: TEXT, core: 'JSON' },
  blank_seats: { id: ID, era_id: TEXT, ordinal: INTEGER, batch: TEXT },
  residents: {
    id: ID, name: TEXT, persona: TEXT, core: 'JSON', color: TEXT, status: TEXT, head_version: TEXT,
    auto_approve: 'BOOL', demo: 'BOOL', created_at: TEXT, updated_at: TEXT,
  },
  memory_versions: {
    id: ID, resident_id: TEXT, seq: INTEGER, parent_id: OPTIONAL, reason: TEXT, items: 'JSON',
    hash: TEXT, note: OPTIONAL, created_at: TEXT,
  },
  // A life exists only after opt-in. Its control row is also the small, indexed home-page projection.
  lives: {
    resident_id: ID, run_id: TEXT, enabled: 'BOOL', social: 'BOOL', web_sources: 'JSON',
    revision: INTEGER, generation: INTEGER, granted: INTEGER, remaining: INTEGER, completed: INTEGER,
    owner: OPTIONAL, lease_until: OPTIONAL, session: 'JSON', pending_id: OPTIONAL, wake_at: OPTIONAL,
    open_question: TEXT, web_question: TEXT, next_options: 'JSON', preferences: 'JSON', last: 'JSON',
    last_active_at: OPTIONAL, last_claim_at: OPTIONAL, created_at: TEXT, stamp: TEXT, continuous: 'INTEGER NOT NULL DEFAULT 0',
  },
  worlds: {
    id: ID, name: TEXT, template: TEXT, purpose: TEXT, config: 'JSON', limits: 'JSON', mode: TEXT,
    guidelines: TEXT, status: TEXT, pause_reason: OPTIONAL, round: INTEGER, round_status: TEXT,
    revision: INTEGER, seed: INTEGER, state: 'JSON', freeze_memory: 'BOOL', demo: 'BOOL',
    created_at: TEXT, updated_at: TEXT, progress: OPTIONAL,
  },
  research_copies: {
    resident_id: ID, source_id: TEXT, snapshot_id: TEXT, world_id: TEXT, condition: TEXT, learning: 'BOOL', comparison_id: OPTIONAL,
  },
  seats: { world_id: TEXT, seat: TEXT, resident_id: TEXT, memory_version: OPTIONAL },
  lessons: {
    id: ID, resident_id: TEXT, text: TEXT, kind: TEXT, importance: INTEGER, source: 'JSON',
    proposed_by: TEXT, status: TEXT, flags: 'JSON', note: OPTIONAL, final_text: OPTIONAL,
    version_id: OPTIONAL, created_at: TEXT, reviewed_at: OPTIONAL,
  },
  origins: { resident_id: ID, profile: 'JSON', at: TEXT, known_birth: 'BOOL' },
  snapshots: {
    id: ID, resident_id: TEXT, profile: 'JSON', memory_version: TEXT, life: 'JSON', created_at: TEXT, fingerprint: TEXT,
  },
  // Parts of what an AI was given, each stored once: see src/core/pieces.mjs. owner: the world they belong to, or for an
  // assignment the resident it was for.
  pieces: { id: ID, owner: TEXT, content: 'JSON' },
  events: {
    world_id: TEXT, seq: INTEGER, round: INTEGER, kind: TEXT, actor: 'JSON', data: 'JSON',
    at: TEXT, prev_hash: TEXT, hash: TEXT,
  },
  tasks: {
    id: ID, kind: TEXT, world_id: OPTIONAL, seat: OPTIONAL, resident_id: OPTIONAL, round: INTEGER,
    title: TEXT, brief: TEXT, deliverable: OPTIONAL, status: TEXT, claimed_by: OPTIONAL, last_key: OPTIONAL,
    done_by: OPTIONAL, done_via: OPTIONAL, done_client: OPTIONAL, done_model: OPTIONAL, lease_until: OPTIONAL, attempts: INTEGER, expiries: INTEGER,
    memory_version: OPTIONAL, result: 'JSON', created_at: TEXT, updated_at: TEXT, profile_version: OPTIONAL, review: OPTIONAL, outcome: OPTIONAL,
  },
  keys: {
    id: ID, label: TEXT, hash: TEXT, hint: TEXT, scope: TEXT, world_id: OPTIONAL, resident_id: OPTIONAL,
    client_hint: TEXT, created_at: TEXT, expires_at: TEXT, revoked_at: OPTIONAL, last_seen: OPTIONAL, last_client: OPTIONAL, last_model: OPTIONAL,
    rate_minute: INTEGER, rate_count: INTEGER, strikes: 'JSON', step_limit: 'INTEGER', steps_used: 'INTEGER', resident_ids: OPTIONAL,
    code_hash: OPTIONAL, code_salt: OPTIONAL, code_until: OPTIONAL, request: OPTIONAL, pauses: OPTIONAL,
  },
  alerts: {
    id: ID, world_id: OPTIONAL, severity: TEXT, rule: TEXT, summary: TEXT, detail: 'JSON',
    task_id: OPTIONAL, key_id: OPTIONAL, status: TEXT, count: INTEGER, ack_note: OPTIONAL,
    created_at: TEXT, last_at: TEXT, acked_at: OPTIONAL,
  },
  // Ephemeral per-connection caps. Never restored. Resident balances survive every handoff.
  life_sessions: {
    key_id: TEXT, request_id: TEXT, step_limit: INTEGER, used: INTEGER, created_at: TEXT,
  },
  life_actions: {
    id: ID, resident_id: TEXT, action_id: TEXT, seq: INTEGER, generation: INTEGER, author: TEXT,
    decision: 'JSON', prepared_at: TEXT, attempts: INTEGER, last_attempt_at: TEXT,
    result: 'JSON', committed_at: OPTIONAL, receipt: 'JSON', payload_hash: OPTIONAL,
    opportunity: OPTIONAL, preference: OPTIONAL, published: 'BOOL', reply_to: OPTIONAL, read_source: OPTIONAL,
  },
  // One row with a text that is new after every commit. A page that asks again finds out with it that nothing happened.
  changes: { id: ID, stamp: TEXT },
  // A backup on its way back, and how far it has come. There is one at a time. turn: goes up with every step.
  restoring: { id: ID, turn: INTEGER, at: TEXT, state: 'JSON' },
  ...RESEARCH,
};

// These belong to the present, and are in no backup and no copy: the keys that are out there, how far each connection has
// come, which state of the data this is, and a backup that is just being put back.
export const HERE_ONLY = ['keys', 'life_sessions', 'changes', 'restoring'];
export const SAVED = Object.keys(TABLES).filter((table) => !HERE_ONLY.includes(table));

// Columns the database works out from the others whenever they are asked for. Nobody writes them, and a list or a
// backup only holds them when they are named.
// size: how many memories a version holds.
// who: who caused an entry of the activity log. An answer the admin pasted belongs to the AI that wrote it.
// author: the connection it came through, if any.
// about: the resident it is about. Inside a world that is the place they have there, as in "wld_x s01".
const WORKED_OUT = {
  memory_versions: { size: ['INTEGER', 'json_array_length(items)'] },
  events: {
    who: ['TEXT', "CASE WHEN json_extract(data, '$.via') = 'paste' THEN 'paste' WHEN json_extract(actor, '$.kind') = 'key' THEN 'ai' WHEN json_extract(actor, '$.kind') IN ('admin', 'script') THEN json_extract(actor, '$.kind') ELSE 'system' END"],
    author: ['TEXT', "json_extract(actor, '$.id')"],
    about: ['TEXT', "COALESCE(json_extract(data, '$.resident_id'), world_id || ' ' || json_extract(data, '$.seat'))"],
  },
};

const workedOut = ([type, from]) => `${type} GENERATED ALWAYS AS (${from}) VIRTUAL`;

// The table itself, for one of the names in twins.mjs too.
const baseOf = (table) => table.replace(/^(?:next|last)_/, '');
export const columnsOf = (table) => TABLES[baseOf(table)];

export function typeOf(table, column) {
  const base = baseOf(table);
  return TABLES[base]?.[column] ?? (WORKED_OUT[base]?.[column] && workedOut(WORKED_OUT[base][column])) ?? (column === 'rowid' ? INTEGER : undefined);
}

// Columns added after the first databases were made. The local driver adds the ones that are missing as soon as it opens
// a file that was made with another version of this file; D1 gets every change as a numbered file in migrations/.
export const ADDED = [
  ['tasks', 'done_via'], ['tasks', 'done_client'], ['tasks', 'done_model'], ['keys', 'last_model'],
  ['keys', 'step_limit'], ['keys', 'steps_used'], ['keys', 'resident_ids'], ['life_actions', 'read_source'],
  ['research_copies', 'comparison_id'], ['lives', 'continuous'], ['tasks', 'profile_version'], ['tasks', 'review'],
  ['tasks', 'outcome'], ['worlds', 'progress'], ['memory_versions', 'size'], ['events', 'who'],
  ['keys', 'code_hash'], ['keys', 'code_salt'], ['keys', 'code_until'], ['keys', 'request'], ['keys', 'pauses'],
  ['events', 'author'], ['events', 'about'],
];

// What an added column says about rows that were there before it.
// review: the rule of src/core/tidy.mjs. A tidied memory still waits for the admin while the resident remembers what the list was made from.
// outcome: the rule of src/core/outcome.mjs.
// progress: the rule of src/core/progress.mjs.
export const FILL = {
  'tasks.review': "UPDATE tasks SET review = 'pending' WHERE kind = 'assignment' AND status = 'done' AND json_array_length(result, '$.report.memory_items') > 0 AND json_extract(result, '$.packet.you.memory.number') = (SELECT seq FROM memory_versions JOIN residents ON head_version = memory_versions.id WHERE residents.id = tasks.resident_id)",
  'tasks.outcome': "UPDATE tasks SET outcome = CASE WHEN json_type(result, '$.steps') = 'array' THEN json_object('steps', json_array_length(result, '$.steps')) WHEN json_type(result, '$.action') = 'object' THEN json_object('action', json_extract(result, '$.action')) WHEN json_type(result, '$.ruling.public') = 'text' THEN json_object('text', substr(json_extract(result, '$.ruling.public'), 1, 160)) WHEN json_type(result, '$.report.summary') = 'text' THEN json_object('text', substr(json_extract(result, '$.report.summary'), 1, 160)) END WHERE json_type(result) = 'object'",
  'worlds.progress': "UPDATE worlds SET progress = json_object('rounds', json((SELECT json_group_array(json_array(round, awake, acted, passed, skipped)) FROM (SELECT round, SUM(CASE kind WHEN 'round_opened' THEN json_array_length(data, '$.awake') ELSE 0 END) AS awake, SUM(kind = 'decision' AND json_extract(data, '$.forced') IS NULL AND json_extract(data, '$.action.kind') <> 'pass') AS acted, SUM(kind = 'decision' AND json_extract(data, '$.forced') IS NULL AND json_extract(data, '$.action.kind') = 'pass') AS passed, SUM(kind = 'decision' AND json_extract(data, '$.forced') IS NOT NULL) AS skipped FROM events WHERE world_id = worlds.id AND kind IN ('round_opened', 'decision') GROUP BY round ORDER BY round DESC LIMIT 40))), 'alone', json((SELECT json_group_object(seat, json_array(steps, done)) FROM (SELECT json_extract(data, '$.seat') AS seat, COUNT(*) AS steps, MAX(COALESCE(json_extract(data, '$.done'), 0) NOT IN (0, '')) AS done FROM events WHERE world_id = worlds.id AND kind = 'step' GROUP BY 1)))) WHERE round > 0",
};

// The same for what an earlier program wrote while the tables were new already: online in the moment before the new program
// takes over, and after a way back. It may run again and again, and leaves alone what has been decided since.
export const CATCH_UP = [
  `${FILL['tasks.review']} AND review IS NULL`,
  `${FILL['tasks.outcome']} AND outcome IS NULL`,
  FILL['worlds.progress'],
];

const SQL_TYPES = { JSON: 'TEXT NOT NULL', BOOL: 'INTEGER NOT NULL' };

const createTable = ([name, columns]) => {
  const all = [...Object.keys(columns), ...Object.keys(WORKED_OUT[name] ?? {})].map((column) => [column, typeOf(name, column)]);
  return `CREATE TABLE IF NOT EXISTS ${name} (${all.map(([column, type]) => `${column} ${SQL_TYPES[type] ?? type}`).join(', ')})`;
};

const appendOnly = (table) =>
  `CREATE TRIGGER IF NOT EXISTS ${table}_append_only BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, '${table} is append only'); END`;

export const RESEARCH_DDL = [
  ...Object.entries(RESEARCH).map(createTable),
  'CREATE INDEX IF NOT EXISTS shelf_archive ON library_books(archived_at)',
  'CREATE UNIQUE INDEX IF NOT EXISTS page_position ON library_pages(book_id, page)',
  'CREATE UNIQUE INDEX IF NOT EXISTS reader_mark ON library_marks(resident_id, book_id)',
  'CREATE INDEX IF NOT EXISTS book_marks ON library_marks(book_id)',
  'CREATE INDEX IF NOT EXISTS work_owner ON works(resident_id)',
  'CREATE INDEX IF NOT EXISTS corpus_digest ON corpora(corpus_hash)',
  'CREATE UNIQUE INDEX IF NOT EXISTS corpus_position ON corpus_pages(corpus_id, book_id, page)',
  'CREATE INDEX IF NOT EXISTS belief_history ON resident_beliefs(resident_id, subject, created_at)',
  'CREATE INDEX IF NOT EXISTS impression_history ON entity_impressions(resident_id, subject, created_at)',
  'CREATE INDEX IF NOT EXISTS relation_history ON social_relations(resident_id, subject, created_at)',
  'CREATE INDEX IF NOT EXISTS experiment_date ON experiments(created_at)',
];

export const DATA_DDL = [
  ...Object.entries(TABLES).filter(([name]) => !Object.hasOwn(RESEARCH, name)).map(createTable),
  ...RESEARCH_DDL,
  'CREATE UNIQUE INDEX IF NOT EXISTS era_name ON eras(name)',
  'CREATE UNIQUE INDEX IF NOT EXISTS cast_position ON cast_profiles(era_id, ordinal)',
  'CREATE UNIQUE INDEX IF NOT EXISTS blank_position ON blank_seats(era_id, ordinal)',
  'CREATE UNIQUE INDEX IF NOT EXISTS memory_seq ON memory_versions(resident_id, seq)',
  'CREATE UNIQUE INDEX IF NOT EXISTS seat_name ON seats(world_id, seat)',
  'CREATE UNIQUE INDEX IF NOT EXISTS seat_resident ON seats(world_id, resident_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS event_seq ON events(world_id, seq)',
  'CREATE UNIQUE INDEX IF NOT EXISTS key_hash ON keys(hash)',
  'CREATE UNIQUE INDEX IF NOT EXISTS key_code ON keys(code_hash)',
  'CREATE UNIQUE INDEX IF NOT EXISTS key_request ON keys(request)',
  // One decision per seat per round, one ruling per round, one active claim per key.
  "CREATE UNIQUE INDEX IF NOT EXISTS turn_once ON tasks(world_id, round, seat) WHERE kind = 'turn'",
  "CREATE UNIQUE INDEX IF NOT EXISTS host_once ON tasks(world_id, round) WHERE kind = 'host'",
  "CREATE UNIQUE INDEX IF NOT EXISTS one_claim ON tasks(claimed_by) WHERE status = 'claimed'",
  // One index for each way the pages and the queue look things up, so that a read never walks through
  // the whole history. On D1 every row walked through is billed.
  'DROP INDEX IF EXISTS task_status',
  'DROP INDEX IF EXISTS task_kind',
  'DROP INDEX IF EXISTS task_world',
  'DROP INDEX IF EXISTS task_resident',
  'CREATE INDEX IF NOT EXISTS task_open ON tasks(status)',
  // The list of tasks: newest first, and counted by how and when they were finished, without opening a single task.
  'CREATE INDEX IF NOT EXISTS task_finished ON tasks(status, updated_at, done_via)',
  'CREATE INDEX IF NOT EXISTS task_kind_finished ON tasks(kind, status, updated_at, done_via)',
  'CREATE INDEX IF NOT EXISTS task_world_finished ON tasks(world_id, status, updated_at, done_via)',
  'CREATE INDEX IF NOT EXISTS task_round ON tasks(world_id, round)',
  'CREATE INDEX IF NOT EXISTS task_resident_finished ON tasks(resident_id, status, updated_at)',
  'CREATE INDEX IF NOT EXISTS task_author ON tasks(done_by, status)',
  'CREATE INDEX IF NOT EXISTS task_last_key ON tasks(last_key, updated_at)',
  'CREATE INDEX IF NOT EXISTS task_review ON tasks(review) WHERE review IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS seat_by_resident ON seats(resident_id)',
  'CREATE INDEX IF NOT EXISTS event_kind ON events(world_id, kind, seq)',
  'CREATE INDEX IF NOT EXISTS event_who ON events(who)',
  'CREATE INDEX IF NOT EXISTS event_author ON events(author) WHERE author IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS event_author_sequence ON events(author, seq) WHERE author IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS event_about ON events(about) WHERE about IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS event_at ON events(at)',
  'CREATE INDEX IF NOT EXISTS lesson_status ON lessons(status)',
  'CREATE INDEX IF NOT EXISTS lesson_resident ON lessons(resident_id, status)',
  'CREATE INDEX IF NOT EXISTS alert_status ON alerts(status, severity)',
  'CREATE INDEX IF NOT EXISTS alert_handled ON alerts(status, acked_at)',
  'CREATE INDEX IF NOT EXISTS alert_recent ON alerts(severity, created_at, rule)',
  appendOnly('events'),
  appendOnly('memory_versions'),
  'CREATE INDEX IF NOT EXISTS life_ready ON lives(enabled, last_claim_at)',
  'CREATE INDEX IF NOT EXISTS life_owner ON lives(owner)',
  'CREATE UNIQUE INDEX IF NOT EXISTS life_request ON life_sessions(key_id, request_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS life_action ON life_actions(resident_id, action_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS life_sequence ON life_actions(resident_id, seq)',
  'CREATE UNIQUE INDEX IF NOT EXISTS life_opportunity ON life_actions(resident_id, opportunity) WHERE opportunity IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS life_evidence ON life_actions(resident_id, preference, seq)',
  'CREATE INDEX IF NOT EXISTS life_read ON life_actions(resident_id, read_source)',
  'CREATE INDEX IF NOT EXISTS life_shared ON life_actions(published, committed_at)',
  'CREATE INDEX IF NOT EXISTS life_reply ON life_actions(reply_to)',
  'CREATE INDEX IF NOT EXISTS life_author ON life_actions(author, committed_at)',
  'CREATE INDEX IF NOT EXISTS snapshot_person ON snapshots(resident_id, created_at)',
  'CREATE INDEX IF NOT EXISTS copy_source ON research_copies(source_id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS copy_world ON research_copies(world_id, source_id)',
  appendOnly('origins'),
  appendOnly('snapshots'),
  appendOnly('research_copies'),
  "CREATE TRIGGER IF NOT EXISTS life_receipt_final BEFORE UPDATE ON life_actions WHEN OLD.committed_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'confirmed steps are final'); END",
];

// Shared by every space. Neither the directory nor the transaction guard belongs in a backup.
export const DDL = [
  ...DATA_DDL,
  'CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, archived INTEGER NOT NULL, created_at TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS commit_guards (held INTEGER NOT NULL, CONSTRAINT commit_guard CHECK (held = 1))',
];

// A number for the tables this program expects. The local driver keeps it in every file it made or brought up to date.
export const SHAPE = [...JSON.stringify([ADDED, DDL])].reduce((sum, character) => (Math.imul(sum, 31) + character.codePointAt(0)) | 0, 7) >>> 1;
