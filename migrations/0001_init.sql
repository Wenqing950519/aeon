-- The tables of src/store/schema.mjs for Cloudflare D1. test/d1.test.mjs fails when the two differ.
-- Never edit a file that has been applied: add the next number instead.

CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE residents (id TEXT PRIMARY KEY, name TEXT NOT NULL, persona TEXT NOT NULL, core TEXT NOT NULL, color TEXT NOT NULL, status TEXT NOT NULL, head_version TEXT NOT NULL, auto_approve INTEGER NOT NULL, demo INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE memory_versions (id TEXT PRIMARY KEY, resident_id TEXT NOT NULL, seq INTEGER NOT NULL, parent_id TEXT, reason TEXT NOT NULL, items TEXT NOT NULL, hash TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL);
CREATE TABLE lessons (id TEXT PRIMARY KEY, resident_id TEXT NOT NULL, text TEXT NOT NULL, kind TEXT NOT NULL, importance INTEGER NOT NULL, source TEXT NOT NULL, proposed_by TEXT NOT NULL, status TEXT NOT NULL, flags TEXT NOT NULL, note TEXT, final_text TEXT, version_id TEXT, created_at TEXT NOT NULL, reviewed_at TEXT);
CREATE TABLE worlds (id TEXT PRIMARY KEY, name TEXT NOT NULL, template TEXT NOT NULL, purpose TEXT NOT NULL, config TEXT NOT NULL, limits TEXT NOT NULL, mode TEXT NOT NULL, guidelines TEXT NOT NULL, status TEXT NOT NULL, pause_reason TEXT, round INTEGER NOT NULL, round_status TEXT NOT NULL, revision INTEGER NOT NULL, seed INTEGER NOT NULL, state TEXT NOT NULL, freeze_memory INTEGER NOT NULL, demo INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE seats (world_id TEXT NOT NULL, seat TEXT NOT NULL, resident_id TEXT NOT NULL, memory_version TEXT);
CREATE TABLE events (world_id TEXT NOT NULL, seq INTEGER NOT NULL, round INTEGER NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, data TEXT NOT NULL, at TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE tasks (id TEXT PRIMARY KEY, kind TEXT NOT NULL, world_id TEXT, seat TEXT, resident_id TEXT, round INTEGER NOT NULL, title TEXT NOT NULL, brief TEXT NOT NULL, deliverable TEXT, status TEXT NOT NULL, claimed_by TEXT, last_key TEXT, done_by TEXT, done_via TEXT, done_client TEXT, done_model TEXT, lease_until TEXT, attempts INTEGER NOT NULL, expiries INTEGER NOT NULL, memory_version TEXT, result TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE keys (id TEXT PRIMARY KEY, label TEXT NOT NULL, hash TEXT NOT NULL, hint TEXT NOT NULL, scope TEXT NOT NULL, world_id TEXT, resident_id TEXT, client_hint TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT, last_seen TEXT, last_client TEXT, last_model TEXT, rate_minute INTEGER NOT NULL, rate_count INTEGER NOT NULL, strikes TEXT NOT NULL);
CREATE TABLE alerts (id TEXT PRIMARY KEY, world_id TEXT, severity TEXT NOT NULL, rule TEXT NOT NULL, summary TEXT NOT NULL, detail TEXT NOT NULL, task_id TEXT, key_id TEXT, status TEXT NOT NULL, count INTEGER NOT NULL, ack_note TEXT, created_at TEXT NOT NULL, last_at TEXT NOT NULL, acked_at TEXT);
CREATE UNIQUE INDEX memory_seq ON memory_versions(resident_id, seq);
CREATE UNIQUE INDEX seat_name ON seats(world_id, seat);
CREATE UNIQUE INDEX seat_resident ON seats(world_id, resident_id);
CREATE UNIQUE INDEX event_seq ON events(world_id, seq);
CREATE UNIQUE INDEX key_hash ON keys(hash);
CREATE UNIQUE INDEX turn_once ON tasks(world_id, round, seat) WHERE kind = 'turn';
CREATE UNIQUE INDEX host_once ON tasks(world_id, round) WHERE kind = 'host';
CREATE UNIQUE INDEX one_claim ON tasks(claimed_by) WHERE status = 'claimed';
CREATE INDEX task_open ON tasks(status);
CREATE INDEX task_kind ON tasks(kind, status);
CREATE INDEX task_world ON tasks(world_id, status);
CREATE INDEX task_round ON tasks(world_id, round);
CREATE INDEX task_resident ON tasks(resident_id, status);
CREATE INDEX task_author ON tasks(done_by, status);
CREATE INDEX task_last_key ON tasks(last_key, updated_at);
CREATE INDEX seat_by_resident ON seats(resident_id);
CREATE INDEX event_kind ON events(world_id, kind, seq);
CREATE INDEX lesson_status ON lessons(status);
CREATE INDEX lesson_resident ON lessons(resident_id, status);
CREATE INDEX alert_status ON alerts(status, severity);
CREATE TRIGGER events_append_only BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'events is append only'); END;
CREATE TRIGGER memory_versions_append_only BEFORE UPDATE ON memory_versions BEGIN SELECT RAISE(ABORT, 'memory_versions is append only'); END;

-- Always empty. A write whose expectation no longer holds breaks the CHECK and undoes its batch, see src/store/d1.mjs.
CREATE TABLE commit_guards (held INTEGER NOT NULL, CONSTRAINT commit_guard CHECK (held = 1));
