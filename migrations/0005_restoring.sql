-- A backup on its way back, and how far it has come. See src/core/restore.mjs.
CREATE TABLE IF NOT EXISTS restoring (id TEXT PRIMARY KEY, turn INTEGER NOT NULL, at TEXT NOT NULL, state TEXT NOT NULL);
