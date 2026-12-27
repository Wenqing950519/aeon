-- The existing tables stay in place. Each new space gets its own tables at creation.
CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, archived INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS event_author_sequence ON events(author, seq) WHERE author IS NOT NULL;
