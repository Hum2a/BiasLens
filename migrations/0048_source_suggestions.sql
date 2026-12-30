-- Outlets readers asked for, one row per website (PRJ-5981). Holds no name, email or IP address.
CREATE TABLE IF NOT EXISTS source_suggestions (
  domain TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_source_suggestions_created ON source_suggestions(created_at);
