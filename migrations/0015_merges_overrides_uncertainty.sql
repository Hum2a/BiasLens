-- Reversible cluster merges, cannot-links, label overrides, UK calendar hooks & personas
ALTER TABLE articles ADD COLUMN uk_calendar_hooks_json TEXT;
ALTER TABLE articles ADD COLUMN personas_json TEXT;

CREATE TABLE IF NOT EXISTS cluster_merges (
  merge_id TEXT PRIMARY KEY,
  from_cluster_id TEXT NOT NULL,
  to_cluster_id TEXT NOT NULL,
  pair_key TEXT NOT NULL,
  status TEXT NOT NULL,
  record_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reverted_at TEXT
);

CREATE TABLE IF NOT EXISTS cluster_cannot_links (
  pair_key TEXT PRIMARY KEY,
  merge_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS label_overrides (
  override_id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL,
  story_id TEXT,
  cluster_id TEXT,
  status TEXT NOT NULL,
  record_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT
);
