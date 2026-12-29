-- Admin source registry revisions with full snapshot + audit metadata (PRJ-5487)
CREATE TABLE IF NOT EXISTS source_registry_revisions (
  revision INTEGER PRIMARY KEY,
  saved_at TEXT NOT NULL,
  saved_by TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  notes TEXT,
  registry_json TEXT NOT NULL,
  publishers_count INTEGER NOT NULL,
  feeds_count INTEGER NOT NULL,
  enabled_feeds_count INTEGER NOT NULL,
  request_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_source_registry_revisions_saved_at ON source_registry_revisions(saved_at DESC);
CREATE INDEX IF NOT EXISTS idx_source_registry_revisions_target ON source_registry_revisions(target_type, target_id, revision DESC);
