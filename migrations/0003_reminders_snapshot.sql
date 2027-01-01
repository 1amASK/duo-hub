CREATE TABLE IF NOT EXISTS reminders_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  snapshot TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  received_at TEXT NOT NULL
);
