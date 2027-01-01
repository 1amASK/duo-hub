-- Duo Hub: reminders created in the app
CREATE TABLE sync_outbox_new (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('notion_hide','notion_restore','notion_edit','reminder_complete','reminder_uncomplete','reminder_create')),
  target_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','applied','cancelled','failed','conflict')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO sync_outbox_new (id, kind, target_id, payload, state, attempts, last_error, created_at, updated_at)
  SELECT id, kind, target_id, payload, state, attempts, last_error, created_at, updated_at FROM sync_outbox;
DROP TABLE sync_outbox;
ALTER TABLE sync_outbox_new RENAME TO sync_outbox;
CREATE INDEX IF NOT EXISTS sync_outbox_state ON sync_outbox(state, created_at);

CREATE TABLE IF NOT EXISTS reminder_creations (
  client_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  list TEXT NOT NULL,
  due TEXT,
  all_day INTEGER NOT NULL CHECK (all_day IN (0,1)),
  notes TEXT,
  queue_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  mutation_id TEXT NOT NULL,
  deleted_at TEXT,
  apple_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
