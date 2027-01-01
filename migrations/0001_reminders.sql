-- Duo Hub Reminders tab D1 schema (free tier)
CREATE TABLE IF NOT EXISTS work_notes (
  day TEXT PRIMARY KEY,
  body TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_note_photos (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL REFERENCES work_notes(day) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 9),
  mime_type TEXT NOT NULL,
  data_url TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(day, position)
);
CREATE INDEX IF NOT EXISTS work_note_photos_day ON work_note_photos(day);

CREATE TABLE IF NOT EXISTS agenda_manual_items (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  time TEXT,
  group_name TEXT NOT NULL CHECK (group_name IN ('your_tasks','track','general','maybe')),
  details TEXT,
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0,1)),
  deleted_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agenda_manual_day ON agenda_manual_items(day);

CREATE TABLE IF NOT EXISTS agenda_overrides (
  source_id TEXT PRIMARY KEY,
  notion_page_id TEXT,
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  done_override INTEGER CHECK (done_override IS NULL OR done_override IN (0,1)),
  title_override TEXT,
  time_override TEXT,
  group_override TEXT CHECK (group_override IS NULL OR group_override IN ('your_tasks','track','general','maybe')),
  details_override TEXT,
  overridden_fields TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reminder_checks (
  reminder_id TEXT PRIMARY KEY,
  due TEXT,
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0,1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_outbox (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('notion_hide','notion_restore','notion_edit','reminder_complete','reminder_uncomplete')),
  target_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','applied','cancelled','failed','conflict')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sync_outbox_state ON sync_outbox(state, created_at);
