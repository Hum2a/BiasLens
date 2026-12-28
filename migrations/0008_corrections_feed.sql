-- Publisher correction/retraction feed linked to clusters/stories (PRJ-5980)
CREATE TABLE IF NOT EXISTS corrections (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  cluster_id TEXT,
  story_id TEXT,
  type TEXT NOT NULL CHECK (type IN ('correction','retraction')),
  severity TEXT NOT NULL CHECK (severity IN ('minor','major','critical')),
  original_headline TEXT NOT NULL,
  corrected_headline TEXT,
  note TEXT NOT NULL,
  source_url TEXT,
  published_at TEXT NOT NULL,
  detected_at TEXT NOT NULL,
  response_time_minutes INTEGER,
  created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_corrections_source ON corrections(source_id, published_at);
CREATE INDEX IF NOT EXISTS idx_corrections_cluster ON corrections(cluster_id);
CREATE INDEX IF NOT EXISTS idx_corrections_story ON corrections(story_id);

INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES ('0008_corrections_feed', '2026-12-28T00:00:00.000Z');
