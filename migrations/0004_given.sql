ALTER TABLE tasks ADD COLUMN profile_version TEXT;
ALTER TABLE tasks ADD COLUMN review TEXT;
UPDATE tasks SET review = 'pending' WHERE kind = 'assignment' AND status = 'done' AND json_array_length(result, '$.report.memory_items') > 0 AND json_extract(result, '$.packet.you.memory.number') = (SELECT seq FROM memory_versions JOIN residents ON head_version = memory_versions.id WHERE residents.id = tasks.resident_id);
CREATE INDEX IF NOT EXISTS task_review ON tasks(review) WHERE review IS NOT NULL;
ALTER TABLE tasks ADD COLUMN outcome TEXT;
UPDATE tasks SET outcome = CASE WHEN json_type(result, '$.steps') = 'array' THEN json_object('steps', json_array_length(result, '$.steps')) WHEN json_type(result, '$.action') = 'object' THEN json_object('action', json_extract(result, '$.action')) WHEN json_type(result, '$.ruling.public') = 'text' THEN json_object('text', substr(json_extract(result, '$.ruling.public'), 1, 160)) WHEN json_type(result, '$.report.summary') = 'text' THEN json_object('text', substr(json_extract(result, '$.report.summary'), 1, 160)) END WHERE json_type(result) = 'object';
DROP INDEX IF EXISTS task_kind;
DROP INDEX IF EXISTS task_world;
DROP INDEX IF EXISTS task_resident;
CREATE INDEX IF NOT EXISTS task_finished ON tasks(status, updated_at, done_via);
CREATE INDEX IF NOT EXISTS task_resident_finished ON tasks(resident_id, status, updated_at);
CREATE INDEX IF NOT EXISTS task_kind_finished ON tasks(kind, status, updated_at, done_via);
CREATE INDEX IF NOT EXISTS task_world_finished ON tasks(world_id, status, updated_at, done_via);
CREATE TABLE IF NOT EXISTS changes (id TEXT PRIMARY KEY, stamp TEXT NOT NULL);
-- Parts of what an AI was given, each stored once. See src/core/pieces.mjs. Tasks from before keep theirs whole.
CREATE TABLE IF NOT EXISTS pieces (id TEXT PRIMARY KEY, owner TEXT NOT NULL, content TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS alert_handled ON alerts(status, acked_at);
CREATE INDEX IF NOT EXISTS alert_recent ON alerts(severity, created_at, rule);
-- How far each world has come, so that a list of worlds never reads a log. See src/core/progress.mjs.
ALTER TABLE worlds ADD COLUMN progress TEXT;
UPDATE worlds SET progress = json_object('rounds', json((SELECT json_group_array(json_array(round, awake, acted, passed, skipped)) FROM (SELECT round, SUM(CASE kind WHEN 'round_opened' THEN json_array_length(data, '$.awake') ELSE 0 END) AS awake, SUM(kind = 'decision' AND json_extract(data, '$.forced') IS NULL AND json_extract(data, '$.action.kind') <> 'pass') AS acted, SUM(kind = 'decision' AND json_extract(data, '$.forced') IS NULL AND json_extract(data, '$.action.kind') = 'pass') AS passed, SUM(kind = 'decision' AND json_extract(data, '$.forced') IS NOT NULL) AS skipped FROM events WHERE world_id = worlds.id AND kind IN ('round_opened', 'decision') GROUP BY round ORDER BY round DESC LIMIT 40))), 'alone', json((SELECT json_group_object(seat, json_array(steps, done)) FROM (SELECT json_extract(data, '$.seat') AS seat, COUNT(*) AS steps, MAX(COALESCE(json_extract(data, '$.done'), 0) NOT IN (0, '')) AS done FROM events WHERE world_id = worlds.id AND kind = 'step' GROUP BY 1)))) WHERE round > 0;
-- Worked out by the database whenever they are asked for. Nothing is stored.
ALTER TABLE memory_versions ADD COLUMN size INTEGER GENERATED ALWAYS AS (json_array_length(items)) VIRTUAL;
ALTER TABLE events ADD COLUMN who TEXT GENERATED ALWAYS AS (CASE WHEN json_extract(data, '$.via') = 'paste' THEN 'paste' WHEN json_extract(actor, '$.kind') = 'key' THEN 'ai' WHEN json_extract(actor, '$.kind') IN ('admin', 'script') THEN json_extract(actor, '$.kind') ELSE 'system' END) VIRTUAL;
CREATE INDEX IF NOT EXISTS event_who ON events(who);
-- One-time codes, which stand in for a key in the text a person gives to an AI. See src/core/key-codes.mjs.
ALTER TABLE keys ADD COLUMN code_hash TEXT;
ALTER TABLE keys ADD COLUMN code_salt TEXT;
ALTER TABLE keys ADD COLUMN code_until TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS key_code ON keys(code_hash);
-- What asked for a connection, so that the same request sent twice makes one. See src/core/invite.mjs.
ALTER TABLE keys ADD COLUMN request TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS key_request ON keys(request);
-- The last times between two visits, by which a connection that keeps coming by itself is known. See src/core/rhythm.mjs.
ALTER TABLE keys ADD COLUMN pauses TEXT;
-- Whose entry of the activity log it is, so that one connection, one resident or one day can be looked up.
ALTER TABLE events ADD COLUMN author TEXT GENERATED ALWAYS AS (json_extract(actor, '$.id')) VIRTUAL;
ALTER TABLE events ADD COLUMN about TEXT GENERATED ALWAYS AS (COALESCE(json_extract(data, '$.resident_id'), world_id || ' ' || json_extract(data, '$.seat'))) VIRTUAL;
CREATE INDEX IF NOT EXISTS event_author ON events(author) WHERE author IS NOT NULL;
CREATE INDEX IF NOT EXISTS event_about ON events(about) WHERE about IS NOT NULL;
CREATE INDEX IF NOT EXISTS event_at ON events(at);
